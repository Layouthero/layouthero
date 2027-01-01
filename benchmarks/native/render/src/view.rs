//! The page as a raster shows it: enlarged and moved.
//!
//! Layout and hit tests work in page px. The pixels of a screen are smaller or larger than that, so
//! the display list is taken through a [`View`] before it is drawn: every length grows with the
//! boxes, and shapes stay as sharp as the raster allows.

use crate::{
    BlendSpec, BlurSpec, BooleanSpec, ClipShape, DisplayItem, MaskSpec, SurfaceFx, Transform,
};
use lh_core::Geometry;
use lh_core::surface::{FillPaint, ImageScaleMode, NodeSurface, Vec2};
use std::collections::HashMap;
use std::sync::Arc;

/// A point `p` of the page is shown at `p * scale + (dx, dy)` in the raster.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct View {
    pub scale: f32,
    pub dx: f32,
    pub dy: f32,
}

impl View {
    #[must_use]
    pub fn is_identity(&self) -> bool {
        self.scale == 1.0 && self.dx == 0.0 && self.dy == 0.0
    }

    #[must_use]
    pub fn transform(&self) -> Transform {
        let mut place = Transform::scale(self.scale, self.scale);
        place.m[12] = self.dx;
        place.m[13] = self.dy;
        place
    }

    /// A box of the page in the raster. Its rotation stays.
    #[must_use]
    pub fn rect(&self, rect: &Geometry) -> Geometry {
        Geometry {
            x: rect.x * self.scale + self.dx,
            y: rect.y * self.scale + self.dy,
            width: rect.width * self.scale,
            height: rect.height * self.scale,
            rotation: rect.rotation,
        }
    }

    /// The part of the page that a raster of this size shows.
    #[must_use]
    pub fn page_area(&self, width: u32, height: u32) -> Geometry {
        Geometry {
            x: -self.dx / self.scale,
            y: -self.dy / self.scale,
            width: width as f32 / self.scale,
            height: height as f32 / self.scale,
            rotation: 0.0,
        }
    }
}

type Shapes = Arc<[ClipShape]>;

/// The display list as `view` shows it.
#[must_use]
pub fn place_items(items: &[DisplayItem], view: &View) -> Vec<DisplayItem> {
    if view.is_identity() {
        return items.to_vec();
    }
    // Layers of one frame share its clip; it is taken through the view once.
    place_all(items, view, &mut HashMap::new())
}

/// The display list as a file shows it: nothing is left out to keep a live preview fast.
pub fn lift_preview_limits(items: &mut [DisplayItem]) {
    for item in items {
        match item {
            DisplayItem::GlyphPaint { fx: Some(fx), .. } => {
                for blur in &mut fx.blurs {
                    blur.preview_budget = None;
                }
            }
            DisplayItem::Surface { fx: Some(fx), .. } => {
                for blur in &mut fx.blurs {
                    blur.preview_budget = None;
                }
                if let Some(group) = fx.blend.as_mut().and_then(|blend| blend.group.as_mut()) {
                    lift_preview_limits(group);
                }
                if let Some(mask) = &mut fx.mask {
                    lift_preview_limits(&mut mask.items);
                }
                for items in fx.boolean.iter_mut().flat_map(|boolean| &mut boolean.args) {
                    lift_preview_limits(items);
                }
            }
            DisplayItem::Clipped { item, .. } => lift_preview_limits(std::slice::from_mut(item)),
            DisplayItem::Faded {
                items, backdrop, ..
            } => {
                lift_preview_limits(items);
                if let Some(item) = backdrop {
                    lift_preview_limits(std::slice::from_mut(item));
                }
            }
            _ => {}
        }
    }
}

type Placed = HashMap<*const ClipShape, Shapes>;

fn place_all(items: &[DisplayItem], view: &View, clips: &mut Placed) -> Vec<DisplayItem> {
    items
        .iter()
        .map(|item| {
            let mut item = item.clone();
            place(&mut item, view, clips);
            item
        })
        .collect()
}

fn place(item: &mut DisplayItem, view: &View, clips: &mut Placed) {
    match item {
        DisplayItem::Rect {
            transform, clip, ..
        }
        | DisplayItem::Ellipse {
            transform, clip, ..
        }
        | DisplayItem::GlyphInk {
            transform, clip, ..
        }
        | DisplayItem::GlyphPaint {
            transform, clip, ..
        }
        | DisplayItem::Text {
            transform, clip, ..
        }
        | DisplayItem::Path {
            transform, clip, ..
        } => {
            *transform = transform.then(&view.transform());
            *clip = clip.map(|clip| view.rect(&clip));
        }
        DisplayItem::Surface {
            rect,
            surface,
            transform,
            clip,
            fx,
            ..
        } => {
            // Widths, radii and blurs are lengths of the raster, so the box is drawn at its size
            // there and not through a matrix.
            *rect = view.rect(rect);
            scale_surface(surface, view.scale);
            if *transform != Transform::identity()
                && let Some(back) = view.transform().inverse()
            {
                *transform = back.then(transform).then(&view.transform());
            }
            *clip = clip.map(|clip| view.rect(&clip));
            if let Some(fx) = fx {
                place_effects(fx, view, clips);
            }
        }
        DisplayItem::Clip { rect, .. } => *rect = view.rect(rect),
        DisplayItem::Faded {
            items, backdrop, ..
        } => {
            for item in items {
                place(item, view, clips);
            }
            if let Some(item) = backdrop {
                place(item, view, clips);
            }
        }
        DisplayItem::Clipped { item, shapes } => {
            place(item, view, clips);
            *shapes = clips
                .entry(shapes.as_ptr())
                .or_insert_with(|| shapes.iter().map(|shape| shape.placed(view)).collect())
                .clone();
        }
        DisplayItem::TransformItem { transform, .. } => {
            *transform = transform.then(&view.transform());
        }
    }
}

fn place_effects(fx: &mut SurfaceFx, view: &View, clips: &mut Placed) {
    let SurfaceFx {
        blurs,
        blend,
        mask,
        boolean,
    } = fx;
    for BlurSpec {
        radius,
        progressive,
        preview_budget,
        ..
    } in blurs
    {
        *radius *= view.scale;
        if let Some(progressive) = progressive {
            progressive.start *= view.scale;
        }
        // The budget is a radius times an area of the page: what a preview skips does not depend
        // on how large it is shown.
        if let Some(budget) = preview_budget {
            *budget *= view.scale * view.scale * view.scale;
        }
    }
    if let Some(BlendSpec {
        group: Some(group), ..
    }) = blend
    {
        *group = place_all(group, view, clips);
    }
    if let Some(MaskSpec { items, .. }) = mask {
        *items = place_all(items, view, clips);
    }
    if let Some(BooleanSpec { args, .. }) = boolean {
        for items in args {
            *items = place_all(items, view, clips);
        }
    }
}

/// Every length of a surface times `scale`. Gradient points are parts of the box and stay.
fn scale_surface(surface: &mut NodeSurface, scale: f32) {
    let grow = |length: &mut f32| *length *= scale;
    let grow_point = |point: &mut Vec2| {
        point.x *= scale;
        point.y *= scale;
    };
    if let Some(corners) = &mut surface.corners {
        corners.radii.iter_mut().for_each(grow);
    }
    for fill in surface.fills.iter_mut().flatten() {
        // An image at its own size grows with the page; the other modes follow the box.
        if let FillPaint::Image {
            scale_mode: Some(ImageScaleMode::Crop | ImageScaleMode::Tile),
            tile_scale,
            ..
        } = &mut fill.paint
        {
            *tile_scale = Some(tile_scale.unwrap_or(1.0) * scale);
        }
    }
    for stroke in surface.strokes.iter_mut().flatten() {
        grow(&mut stroke.thickness);
        stroke.dash.iter_mut().for_each(grow);
    }
    for shadow in surface.shadows.iter_mut().flatten() {
        grow(&mut shadow.blur);
        grow(&mut shadow.spread);
        grow(&mut shadow.offset_x);
        grow(&mut shadow.offset_y);
    }
    if let Some(blur) = &mut surface.blur {
        grow(&mut blur.radius);
    }
    // Curves on a grid are drawn to fit the box, which is zoomed already.
    if lh_core::icons::drawing_box_of(surface).is_some() {
        lh_core::icons::scale_line_width(surface, scale);
    } else {
        for curve in surface.curves.iter_mut().flatten() {
            for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
                grow_point(point);
            }
        }
    }
    if let Some(network) = &mut surface.network {
        for vertex in &mut network.vertices {
            vertex.x *= scale;
            vertex.y *= scale;
        }
    }
    // The size the points were written for grows with them.
    lh_core::path_box::scale_path_box(surface, scale);
}
