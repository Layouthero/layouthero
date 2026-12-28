use std::collections::{BTreeMap, BTreeSet};

use lh_core::surface::{FillPaint, NodeSurface};
use lh_render::gif_motion::{GifFrame, with_frames};
use lh_render::{item_bounds, surface_fx::SurfaceFx};

use super::*;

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

fn outset(mut bounds: Geometry, by: f32) -> Geometry {
    bounds.x -= by;
    bounds.y -= by;
    bounds.width += 2.0 * by;
    bounds.height += 2.0 * by;
    bounds
}

fn effects(fx: &SurfaceFx) -> impl Iterator<Item = &DisplayItem> {
    fx.mask
        .iter()
        .flat_map(|mask| &mask.items)
        .chain(
            fx.blend
                .iter()
                .filter_map(|blend| blend.group.as_ref())
                .flatten(),
        )
        .chain(
            fx.boolean
                .iter()
                .flat_map(|boolean| boolean.args.iter().flatten()),
        )
}

fn fills(surface: &NodeSurface) -> impl Iterator<Item = &str> {
    surface.fills.iter().flatten().filter_map(|fill| {
        if let FillPaint::Image { asset_ref, .. } = &fill.paint
            && fill.visible
            && fill.opacity > 0.0
        {
            Some(asset_ref.as_str())
        } else {
            None
        }
    })
}

/// Which pictures of interest an item samples, including images inside masks and isolated groups.
fn collect<'a>(item: &'a DisplayItem, used: &mut BTreeSet<&'a str>) {
    match item {
        DisplayItem::Clipped { item, .. } => collect(item, used),
        DisplayItem::Faded {
            items, backdrop, ..
        } => {
            for item in items.iter().chain(backdrop.as_deref()) {
                collect(item, used);
            }
        }
        DisplayItem::Surface {
            image, surface, fx, ..
        } => {
            used.extend(image.as_deref());
            used.extend(fills(surface));
            for item in fx.iter().flat_map(|fx| effects(fx)) {
                collect(item, used);
            }
        }
        DisplayItem::GlyphPaint { surface, fx, .. } => {
            used.extend(fills(surface));
            for item in fx.iter().flat_map(|fx| effects(fx)) {
                collect(item, used);
            }
        }
        _ => {}
    }
}

fn reach(item: &DisplayItem) -> f32 {
    match item {
        DisplayItem::Clipped { item, .. } => reach(item),
        DisplayItem::Faded {
            items, backdrop, ..
        } => items.iter().chain(backdrop.as_deref()).map(reach).sum(),
        DisplayItem::Surface { fx, .. } | DisplayItem::GlyphPaint { fx, .. } => {
            fx.as_ref().map_or(0.0, |fx| {
                fx.blurs.iter().map(|blur| blur.reach()).sum::<f32>()
                    + effects(fx).map(reach).sum::<f32>()
            })
        }
        _ => 0.0,
    }
}

fn ink(item: &DisplayItem) -> Option<Geometry> {
    match item {
        DisplayItem::Clipped { item, .. } => ink(item),
        DisplayItem::Faded {
            items, backdrop, ..
        } => items
            .iter()
            .chain(backdrop.as_deref())
            .filter_map(ink)
            .reduce(union),
        DisplayItem::Surface { surface, fx, .. } | DisplayItem::GlyphPaint { surface, fx, .. } => {
            item_bounds(item).map(|bounds| {
                let bounds = outset(
                    bounds,
                    lh_render::ink_margin(surface) * std::f32::consts::SQRT_2,
                );
                fx.iter()
                    .flat_map(|fx| effects(fx))
                    .filter_map(ink)
                    .fold(bounds, union)
            })
        }
        _ => item_bounds(item),
    }
}

impl ProjectionSession {
    /// World-space ink bounds affected by a listed asset, plus the sampling reach of scene blurs.
    pub(crate) fn motion_bounds(&self) -> (BTreeMap<String, Vec<Geometry>>, f32) {
        let Some(listed) = self
            .document
            .as_ref()
            .and_then(|doc| doc.animated_pictures.as_ref())
        else {
            return (BTreeMap::new(), 0.0);
        };
        let listed = listed.iter().map(String::as_str).collect::<BTreeSet<_>>();
        let mut found: BTreeMap<String, Vec<Geometry>> = BTreeMap::new();
        let base = self.base();
        let halo = self.items.iter().map(reach).sum::<f32>();
        for item in &self.items {
            let mut used = BTreeSet::new();
            collect(item, &mut used);
            let mut moving = used.intersection(&listed).peekable();
            if moving.peek().is_none() {
                continue;
            }
            if let Some(bounds) = ink(item) {
                let mut bounds = outset(bounds, halo + 1.0);
                bounds.x += base.0;
                bounds.y += base.1;
                for id in moving {
                    found.entry((*id).to_owned()).or_default().push(bounds);
                }
            }
        }
        (found, halo)
    }

    /// Replay the same retained display list into a small image on the original raster grid.
    /// No selected frame is installed in the still registry or stored on a projection.
    pub(crate) fn draw_motion_region(
        &mut self,
        region: RenderRegion,
        frames: &[(String, GifFrame)],
    ) -> Vec<u8> {
        let window = Window {
            region,
            base: self.base(),
        };
        let (mut items, _) = cull_for_frame(
            &self.items,
            self.unknown_effect,
            &window.view(),
            region.width,
            region.height,
        );
        lift_preview_limits(&mut items);
        with_frames(
            frames.iter().map(|(id, frame)| (id.as_str(), frame)),
            || {
                rasterize_cached(&items, region.width, region.height, &mut self.geom_cache)
                    .into_image()
                    .into_raw()
            },
        )
    }
}
