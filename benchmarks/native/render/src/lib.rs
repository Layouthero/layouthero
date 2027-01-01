//! CPU display-list rasterizer — N0-08 spike. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! N0-08 scope: display list -> RGBA buffer -> PNG; hit test; clip/transform;
//! deterministic output comparable at 320/390/768 widths against OpenPencil comparator.
//!
//! A pixel on the edge of a shape is painted by the part of it that the shape covers. Text ink is
//! real glyph outlines supplied as contours; this rasterizer does not draw a rectangle per glyph.

use image::RgbaImage;
use lh_core::surface::NodeSurface;
use lh_core::{Geometry, Id, NodeKind, Paint};
pub use surface_paint::{has_paint_effects, ink_margin};

pub mod assets;
mod box_shape;
mod coverage;
mod faded;
pub mod flatten;
pub mod gif_motion;
mod glyph_paint;
pub mod outline;
mod picture;
pub use picture::{Resampling, with_resampling};
pub mod surface_fx;
pub mod surface_outline;
mod surface_paint;
pub mod surface_path;
pub use box_shape::{Clip, ClipShape};
pub use surface_fx::{
    BLUR_PREVIEW_BUDGET, BlendSpec, BlurSpec, BooleanSpec, MaskSpec, SurfaceFx, is_boolean_op,
};
mod view;
pub use view::{View, lift_preview_limits, place_items};

pub mod cache;
pub use cache::{
    DEFAULT_GEOMETRY_CACHE_CAPACITY, GeometryCache, GeometryCacheKey, GeometryCacheStats,
    LocalVectorShape, PathCommand, TessellatedGeometry, contours_hit_test, tessellate_local_shape,
    transform_contours,
};

/// A 4x4 column-major transform matrix (simplified: only translate + scale used).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transform {
    pub m: [f32; 16],
}

impl Transform {
    pub fn identity() -> Self {
        Self {
            m: [
                1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
            ],
        }
    }
    pub fn translate(x: f32, y: f32) -> Self {
        let mut t = Self::identity();
        t.m[12] = x;
        t.m[13] = y;
        t
    }
    pub fn scale(sx: f32, sy: f32) -> Self {
        let mut s = Self::identity();
        s.m[0] = sx;
        s.m[5] = sy;
        s
    }
    /// Transform a point (returns x, y).
    pub fn point(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.m[0] * x + self.m[4] * y + self.m[12],
            self.m[1] * x + self.m[5] * y + self.m[13],
        )
    }
    /// Rotation by `degrees` (clockwise on screen, y down) about a point. Quarter turns are exact.
    #[must_use]
    pub fn rotate_about(cx: f32, cy: f32, degrees: f32) -> Self {
        let turn = degrees.rem_euclid(360.0);
        let (sin, cos) = if turn == 90.0 {
            (1.0, 0.0)
        } else if turn == 180.0 {
            (0.0, -1.0)
        } else if turn == 270.0 {
            (-1.0, 0.0)
        } else {
            turn.to_radians().sin_cos()
        };
        let mut t = Self::identity();
        t.m[0] = cos;
        t.m[1] = sin;
        t.m[4] = -sin;
        t.m[5] = cos;
        t.m[12] = cx - cos * cx + sin * cy;
        t.m[13] = cy - sin * cx - cos * cy;
        t
    }
    /// This transform followed by `outer`.
    #[must_use]
    pub fn then(&self, outer: &Self) -> Self {
        let (a, b) = (&self.m, &outer.m);
        let mut t = Self::identity();
        t.m[0] = b[0] * a[0] + b[4] * a[1];
        t.m[1] = b[1] * a[0] + b[5] * a[1];
        t.m[4] = b[0] * a[4] + b[4] * a[5];
        t.m[5] = b[1] * a[4] + b[5] * a[5];
        (t.m[12], t.m[13]) = outer.point(a[12], a[13]);
        t
    }
    /// The transform back, or `None` when it squashes the plane.
    #[must_use]
    pub fn inverse(&self) -> Option<Self> {
        let m = &self.m;
        let det = m[0] * m[5] - m[1] * m[4];
        if !det.is_finite() || det.abs() < 1.0e-12 {
            return None;
        }
        let mut t = Self::identity();
        t.m[0] = m[5] / det;
        t.m[1] = -m[1] / det;
        t.m[4] = -m[4] / det;
        t.m[5] = m[0] / det;
        t.m[12] = -(t.m[0] * m[12] + t.m[4] * m[13]);
        t.m[13] = -(t.m[1] * m[12] + t.m[5] * m[13]);
        Some(t)
    }
    /// Length scale of the matrix (square root of the area scale).
    #[must_use]
    pub fn length_scale(&self) -> f32 {
        let m = &self.m;
        (m[0] * m[5] - m[1] * m[4]).abs().sqrt()
    }
    /// Axis-aligned bounding box of a rect after transform (approx: corners).
    pub fn rect_bbox(&self, x: f32, y: f32, w: f32, h: f32) -> (f32, f32, f32, f32) {
        let pts = [
            self.point(x, y),
            self.point(x + w, y),
            self.point(x, y + h),
            self.point(x + w, y + h),
        ];
        let min_x = pts.iter().map(|p| p.0).fold(f32::INFINITY, f32::min);
        let max_x = pts.iter().map(|p| p.0).fold(f32::NEG_INFINITY, f32::max);
        let min_y = pts.iter().map(|p| p.1).fold(f32::INFINITY, f32::min);
        let max_y = pts.iter().map(|p| p.1).fold(f32::NEG_INFINITY, f32::max);
        (min_x, min_y, max_x - min_x, max_y - min_y)
    }
}

/// Matrix of a box: `rect.rotation` degrees about its centre, then `transform`. `None` when the box
/// stays upright, so that it is painted by its bounding box.
#[must_use]
pub fn placement(rect: &Geometry, transform: &Transform) -> Option<Transform> {
    if rect.rotation.rem_euclid(360.0) == 0.0 || !rect.rotation.is_finite() {
        let m = &transform.m;
        return (m[1] != 0.0 || m[4] != 0.0).then_some(*transform);
    }
    let (cx, cy) = (rect.x + rect.width / 2.0, rect.y + rect.height / 2.0);
    Some(Transform::rotate_about(cx, cy, rect.rotation).then(transform))
}

/// Upright bounding box of a placed box.
#[must_use]
pub fn placed_bounds(rect: &Geometry, transform: &Transform) -> Geometry {
    let matrix = placement(rect, transform).unwrap_or(*transform);
    let (x, y, width, height) = matrix.rect_bbox(rect.x, rect.y, rect.width, rect.height);
    Geometry {
        x,
        y,
        width,
        height,
        rotation: 0.0,
    }
}

/// A display-list item. A box sits at `rect`, turned by `rect.rotation` degrees about its centre,
/// then moved by `transform`.
#[derive(Debug, Clone)]
pub enum DisplayItem {
    Rect {
        id: Id,
        rect: Geometry,
        paint: Paint,
        transform: Transform,
        clip: Option<Geometry>,
    },
    Ellipse {
        id: Id,
        rect: Geometry,
        paint: Paint,
        transform: Transform,
        clip: Option<Geometry>,
    },
    /// Positioned glyph outlines in CSS px (y down), moved by `transform` like the box they belong
    /// to. Not one quad per glyph.
    GlyphInk {
        id: Id,
        rect: Geometry,
        paint: Paint,
        contours: std::sync::Arc<Vec<Vec<(f32, f32)>>>,
        transform: Transform,
        clip: Option<Geometry>,
    },
    /// The fills and strokes on the letters of a text (`paint.on-content.1`), drawn in place of
    /// the glyphs in the colour of the layer. `rect` is the box of the layer, which the paint is
    /// laid over, and `cut` the box the letters are cut to: larger where letters reach out of it.
    GlyphPaint {
        id: Id,
        rect: Geometry,
        cut: Geometry,
        paint: Paint,
        surface: NodeSurface,
        /// The letters in the colour of the layer, which the fills paint.
        fill: std::sync::Arc<Vec<Vec<(f32, f32)>>>,
        /// Every letter, which the strokes go around.
        outline: std::sync::Arc<Vec<Vec<(f32, f32)>>>,
        transform: Transform,
        clip: Option<Geometry>,
        /// The layer blurs and the blend mode of the text (`paint.on-content.2`).
        fx: Option<Box<SurfaceFx>>,
    },
    Text {
        id: Id,
        rect: Geometry,
        runs: Vec<lh_text::GlyphRun>,
        font_size: f32,
        transform: Transform,
        clip: Option<Geometry>,
    },
    /// Vector path with local shape separated from transform so transforms reuse cached tessellation (PF10).
    Path {
        id: Id,
        rect: Geometry,
        shape: LocalVectorShape,
        paint: Paint,
        transform: Transform,
        clip: Option<Geometry>,
    },
    Clip {
        id: Id,
        rect: Geometry,
    },
    /// An item inside frames whose clip is not an upright rectangle (round corners, rotation).
    /// The upright part of the clip is the `clip` of the item itself.
    Clipped {
        item: Box<DisplayItem>,
        shapes: std::sync::Arc<[ClipShape]>,
    },
    /// A layer below full opacity with everything in it (`paint.opacity.1`). The items carry
    /// their own clips; `opacity` does not change what a click lands on.
    Faded {
        opacity: f32,
        /// How the faded picture is mixed with what is below.
        mode: String,
        items: Vec<DisplayItem>,
        /// The layer's blur of what is behind it, which fades with the layer.
        backdrop: Option<Box<DisplayItem>>,
    },
    TransformItem {
        id: Id,
        transform: Transform,
    },
    /// Paint, stroke, shadow and gradient stack (ED21–ED28).
    Surface {
        id: Id,
        rect: Geometry,
        paint: Paint,
        kind: NodeKind,
        surface: NodeSurface,
        transform: Transform,
        clip: Option<Geometry>,
        /// Asset of an image layer, stretched over the box above the fills.
        image: Option<std::sync::Arc<str>>,
        /// Mask and boolean effects resolved from other nodes (ED28, ED29).
        fx: Option<Box<SurfaceFx>>,
    },
}

/// Intersect two axis-aligned rectangles. Returns a zero-area rectangle if disjoint.
#[must_use]
pub fn intersect_geometry(a: Geometry, b: Geometry) -> Geometry {
    let x0 = a.x.max(b.x);
    let y0 = a.y.max(b.y);
    let x1 = (a.x + a.width).min(b.x + b.width);
    let y1 = (a.y + a.height).min(b.y + b.height);
    Geometry {
        x: x0,
        y: y0,
        width: (x1 - x0).max(0.0),
        height: (y1 - y0).max(0.0),
        rotation: 0.0,
    }
}

fn clip_contains(clip: Option<Geometry>, px: f32, py: f32) -> bool {
    let Some(c) = clip else {
        return true;
    };
    if c.width <= 0.0 || c.height <= 0.0 {
        return false;
    }
    px >= c.x && px < c.x + c.width && py >= c.y && py < c.y + c.height
}

/// Rasterizer state: RGBA buffer + clip stack.
pub struct Rasterizer {
    width: u32,
    height: u32,
    buf: Vec<u8>,
    clip_stack: Vec<Option<Geometry>>,
    /// Shaped clips of the item being drawn.
    clip_shapes: std::sync::Arc<[ClipShape]>,
    /// Paint every visible colour opaque, see [`Clip::outline`].
    outline: bool,
    /// Of painted letters and of paths, draw the shadows without what casts them.
    shadows_only: bool,
}

impl Rasterizer {
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            buf: vec![0u8; (width * height * 4) as usize],
            clip_stack: vec![None],
            clip_shapes: std::sync::Arc::from([]),
            outline: false,
            shadows_only: false,
        }
    }

    /// Of painted letters and of paths draw the shadows alone, for a file that takes them as
    /// pictures. A box with no paint of its own shows its shadows alone by itself.
    pub fn only_shadows(&mut self) {
        self.shadows_only = true;
    }

    fn clip_rect(&self) -> Option<Geometry> {
        self.clip_stack.last().cloned().flatten()
    }

    fn clip<'a>(&self, shapes: &'a [ClipShape]) -> Clip<'a> {
        Clip {
            rect: self.clip_rect(),
            shapes,
            outline: self.outline,
            shadows_only: self.shadows_only,
        }
    }

    /// Fill an axis-aligned rect with paint color, respecting current clip.
    fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, paint: &Paint) {
        let shapes = self.clip_shapes.clone();
        let clip = self.clip(&shapes);
        let Some(color) = surface_paint::paint_rgba(paint).map(|color| clip.ink(color)) else {
            return;
        };
        let rect = Geometry {
            x,
            y,
            width: w.max(0.0),
            height: h.max(0.0),
            rotation: 0.0,
        };
        let rect = clip.rect.map_or(rect, |c| intersect_geometry(rect, c));
        let (right, bottom) = (rect.x + rect.width, rect.y + rect.height);
        let limit = |edge: f32, most: u32| edge.clamp(0.0, most as f32) as u32;
        // Pixels the rect touches, and the columns it fills from side to side.
        let (x0, x1) = (
            limit(rect.x.floor(), self.width),
            limit(right.ceil(), self.width),
        );
        let (y0, y1) = (
            limit(rect.y.floor(), self.height),
            limit(bottom.ceil(), self.height),
        );
        let (from, to) = (rect.x.ceil().max(0.0) as u32, right.floor().max(0.0) as u32);
        for yy in y0..y1 {
            let row = box_shape::overlap(yy as f32 + 0.5, 1.0, rect.y, rect.height);
            let start = (yy * self.width * 4) as usize;
            let mut run = (x1, x1);
            if row >= 1.0 && color.a == 255 && from.max(x0) < to.min(x1) {
                let (from, to) = (from.max(x0), to.min(x1));
                run = clip.whole_run(yy as f32 + 0.5, (from, to));
            }
            if run.0 < run.1 {
                let bytes = start + run.0 as usize * 4..start + run.1 as usize * 4;
                surface_paint::blend_run(&mut self.buf[bytes], color);
            }
            for xx in (x0..run.0).chain(run.1..x1) {
                let mut cover = row * box_shape::overlap(xx as f32 + 0.5, 1.0, rect.x, rect.width);
                if !shapes.is_empty() {
                    cover = cover.min(clip.cover(xx as f32 + 0.5, yy as f32 + 0.5));
                }
                let at = start + xx as usize * 4;
                surface_paint::blend_over(
                    &mut self.buf[at..at + 4],
                    surface_paint::faded(color, cover),
                );
            }
        }
    }

    /// Fill a placed rectangle or ellipse.
    fn fill_box(&mut self, rect: &Geometry, transform: &Transform, kind: NodeKind, paint: &Paint) {
        let matrix = placement(rect, transform);
        let (x, y, w, h) = transform.rect_bbox(rect.x, rect.y, rect.width, rect.height);
        if matrix.is_none() && kind != NodeKind::Ellipse {
            self.fill_rect(x, y, w, h, paint);
            return;
        }
        let shapes = self.clip_shapes.clone();
        let clip = self.clip(&shapes);
        surface_paint::paint_box(
            &mut self.buf,
            (self.width, self.height),
            if matrix.is_some() {
                (rect.x, rect.y, rect.width, rect.height)
            } else {
                (x, y, w, h)
            },
            matrix.as_ref(),
            kind,
            paint,
            &NodeSurface::default(),
            None,
            clip,
        );
    }

    /// Fill closed contours, taken through `matrix`, with the nonzero winding rule. Ink stays in
    /// the clip rectangle.
    fn fill_contours(
        &mut self,
        contours: &[Vec<(f32, f32)>],
        matrix: Option<&Transform>,
        paint: &Paint,
    ) {
        let shapes = self.clip_shapes.clone();
        let clip = self.clip(&shapes);
        let Some(color) = surface_paint::paint_rgba(paint).map(|color| clip.ink(color)) else {
            return;
        };
        let mut all = coverage::bounds(&[]);
        for contour in contours {
            let (left, right, top, bottom) = match matrix {
                Some(m) => {
                    let points: Vec<_> = contour.iter().map(|p| m.point(p.0, p.1)).collect();
                    coverage::bounds(&points)
                }
                None => coverage::bounds(contour),
            };
            all = (
                all.0.min(left),
                all.1.max(right),
                all.2.min(top),
                all.3.max(bottom),
            );
        }
        let pixel = |edge: f32, most: u32| edge.clamp(0.0, most as f32) as u32;
        let area = clip.limit((
            pixel(all.0.floor(), self.width),
            pixel(all.2.floor(), self.height),
            pixel(all.1.ceil(), self.width),
            pixel(all.3.ceil(), self.height),
        ));
        let (width, buf) = (self.width, &mut self.buf);
        let whole = clip.rect.is_none_or(|c| {
            all.0 >= c.x && all.1 <= c.x + c.width && all.2 >= c.y && all.3 <= c.y + c.height
        });
        let clipped = !whole || !shapes.is_empty();
        coverage::fill_rows(contours, matrix, area, |yy, row| {
            let columns = (area.0, area.2);
            let clipped = clipped && clip.whole_run(yy as f32 + 0.5, columns) != columns;
            for (xx, cover) in (area.0..).zip(row) {
                if *cover == 0 {
                    continue;
                }
                let mut cover = coverage::part(*cover);
                if clipped {
                    cover = cover.min(clip.cover(xx as f32 + 0.5, yy as f32 + 0.5));
                }
                let at = ((yy * width + xx) * 4) as usize;
                surface_paint::blend_over(&mut buf[at..at + 4], surface_paint::faded(color, cover));
            }
        });
    }

    pub fn push_clip(&mut self, rect: Geometry) {
        let next = match self.clip_rect() {
            Some(cur) => intersect_geometry(cur, rect),
            None => rect,
        };
        self.clip_stack.push(Some(next));
    }
    pub fn pop_clip(&mut self) {
        if self.clip_stack.len() > 1 {
            self.clip_stack.pop();
        }
    }

    pub fn into_image(self) -> RgbaImage {
        RgbaImage::from_raw(self.width, self.height, self.buf).expect("buffer size mismatch")
    }

    /// Wrap an existing RGBA buffer (length `width * height * 4`) so a retained
    /// frame can be updated in place by [`Self::redraw_regions`] (PF07).
    #[must_use]
    pub fn from_raw(width: u32, height: u32, buf: Vec<u8>) -> Self {
        assert_eq!(
            buf.len(),
            (width * height * 4) as usize,
            "buffer size mismatch"
        );
        Self {
            width,
            height,
            buf,
            clip_stack: vec![None],
            clip_shapes: std::sync::Arc::from([]),
            outline: false,
            shadows_only: false,
        }
    }
}

/// Build a display list from a laid-out document: one Rect per node + Text for Text-kind nodes.
pub fn build_display_list(
    doc: &lh_core::Document,
    result: &lh_layout::LayoutResult,
) -> Vec<DisplayItem> {
    let mut items: Vec<DisplayItem> = Vec::new();
    for page in &doc.manifest.pages {
        let by_id: std::collections::HashMap<&str, &lh_core::Node> = page
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        let mut seen = std::collections::HashSet::new();
        // Paint order: parent, then children by `stack_order` and layer order (`first_on_top`
        // turns the layer order round), through the one ordering function of `lh_core`.
        for root in &page.ordered_root_ids {
            if let Some(root) = by_id.get(root.as_str()) {
                visit_node(root, &by_id, &mut seen, result, &mut items);
            }
        }
        // Anything the roots did not reach keeps its place in the page list.
        for node in &page.nodes {
            if !seen.contains(node.id.as_str()) {
                push_display_item(node, result, &mut items);
            }
        }
    }
    items
}

fn visit_node(
    node: &lh_core::Node,
    by_id: &std::collections::HashMap<&str, &lh_core::Node>,
    seen: &mut std::collections::HashSet<String>,
    result: &lh_layout::LayoutResult,
    items: &mut Vec<DisplayItem>,
) {
    if !seen.insert(node.id.as_str().to_string()) {
        return;
    }
    push_display_item(node, result, items);
    let children: Vec<&lh_core::Node> = node
        .children
        .iter()
        .filter_map(|child| by_id.get(child.as_str()).copied())
        .collect();
    let owned: Vec<lh_core::Node> = children.iter().map(|child| (*child).clone()).collect();
    for index in lh_core::layout_order::ordered_child_indices(&owned, &node.layout) {
        visit_node(children[index], by_id, seen, result, items);
    }
}

fn push_display_item(
    node: &lh_core::Node,
    result: &lh_layout::LayoutResult,
    items: &mut Vec<DisplayItem>,
) {
    {
        let resolved = match result.nodes.get(&node.id) {
            Some(r) => r,
            None => return,
        };
        let b = resolved.box_;
        let t = Transform::translate(b.x, b.y);
        match node.kind {
            NodeKind::Text => {
                // Record the box for hit testing and read canonical font_size
                // when a text body is present. Outlines arrive as GlyphInk.
                let font_size = node
                    .text
                    .as_ref()
                    .map_or_else(|| b.height.max(12.0), |body| body.font_size);
                items.push(DisplayItem::Text {
                    id: node.id.clone(),
                    rect: Geometry {
                        x: b.x,
                        y: b.y,
                        width: b.width,
                        height: b.height,
                        rotation: 0.0,
                    },
                    runs: Vec::new(),
                    font_size,
                    transform: t,
                    clip: None,
                });
            }
            _ if (node.surface.is_some() || node.shape.is_some())
                && !matches!(node.kind, NodeKind::Text) =>
            {
                items.push(DisplayItem::Surface {
                    id: node.id.clone(),
                    rect: Geometry {
                        x: b.x,
                        y: b.y,
                        width: b.width,
                        height: b.height,
                        rotation: 0.0,
                    },
                    paint: node.paint.clone(),
                    kind: node.kind,
                    surface: match &node.shape {
                        Some(shape) => lh_core::shapes::shape_surface(
                            shape,
                            node.surface.as_ref(),
                            b.width,
                            b.height,
                        ),
                        None => node.surface.clone().unwrap_or_default(),
                    },
                    transform: t,
                    clip: None,
                    image: None,
                    fx: None,
                });
            }
            NodeKind::Ellipse => {
                items.push(DisplayItem::Ellipse {
                    id: node.id.clone(),
                    rect: Geometry {
                        x: b.x,
                        y: b.y,
                        width: b.width,
                        height: b.height,
                        rotation: 0.0,
                    },
                    paint: node.paint.clone(),
                    transform: t,
                    clip: None,
                });
            }
            _ => {
                items.push(DisplayItem::Rect {
                    id: node.id.clone(),
                    rect: Geometry {
                        x: b.x,
                        y: b.y,
                        width: b.width,
                        height: b.height,
                        rotation: 0.0,
                    },
                    paint: node.paint.clone(),
                    transform: t,
                    clip: None,
                });
            }
        }
    }
}

/// Rasterize a display list to an RGBA buffer.
pub fn rasterize(items: &[DisplayItem], width: u32, height: u32) -> Rasterizer {
    let mut r = Rasterizer::new(width, height);
    r.draw_items(items);
    r
}

/// Rasterize a display list using a persistent [`GeometryCache`] for `DisplayItem::Path` items (PF10).
pub fn rasterize_cached(
    items: &[DisplayItem],
    width: u32,
    height: u32,
    cache: &mut GeometryCache,
) -> Rasterizer {
    let mut r = Rasterizer::new(width, height);
    r.draw_items_cached(items, cache);
    r
}

/// How far an item's ink may extend beyond its geometric bounds (PF07/PF08).
///
/// Solid fills have margin 0. Effects such as a shadow blur expand the bounds
/// by a known margin. [`EffectExtent::Unknown`] means the extent cannot be
/// bounded: the item is never culled and a change to it forces a full redraw.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum EffectExtent {
    Margin(f32),
    Unknown,
}

/// Axis-aligned ink bounds of an item after its transform, ignoring clip.
/// Returns `None` for items that paint no ink (clip/transform markers).
#[must_use]
pub fn item_bounds(item: &DisplayItem) -> Option<Geometry> {
    let (local_rect, transform) = match item {
        DisplayItem::Rect {
            rect, transform, ..
        }
        | DisplayItem::Ellipse {
            rect, transform, ..
        }
        | DisplayItem::Surface {
            rect, transform, ..
        }
        | DisplayItem::Text {
            rect, transform, ..
        }
        | DisplayItem::GlyphInk {
            rect, transform, ..
        }
        | DisplayItem::GlyphPaint {
            cut: rect,
            transform,
            ..
        } => (*rect, transform),
        DisplayItem::Path {
            rect,
            shape,
            transform,
            ..
        } => {
            let local = if rect.width > 0.0 && rect.height > 0.0 {
                *rect
            } else {
                shape.local_bounds()
            };
            (local, transform)
        }
        DisplayItem::Clipped { item, .. } => return item_bounds(item),
        DisplayItem::Faded {
            items, backdrop, ..
        } => {
            return items
                .iter()
                .chain(backdrop.as_deref())
                .filter_map(item_bounds)
                .reduce(|a, b| {
                    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
                    Geometry {
                        x,
                        y,
                        width: (a.x + a.width).max(b.x + b.width) - x,
                        height: (a.y + a.height).max(b.y + b.height) - y,
                        rotation: 0.0,
                    }
                });
        }
        DisplayItem::Clip { .. } | DisplayItem::TransformItem { .. } => return None,
    };
    Some(placed_bounds(&local_rect, transform))
}

fn expand(bounds: Geometry, margin: f32) -> Geometry {
    Geometry {
        x: bounds.x - margin,
        y: bounds.y - margin,
        width: bounds.width + 2.0 * margin,
        height: bounds.height + 2.0 * margin,
        rotation: 0.0,
    }
}

fn intersects(a: Geometry, b: Geometry) -> bool {
    a.width > 0.0
        && a.height > 0.0
        && b.width > 0.0
        && b.height > 0.0
        && a.x < b.x + b.width
        && b.x < a.x + a.width
        && a.y < b.y + b.height
        && b.y < a.y + a.height
}

/// Off-view culling (PF08). Keep items whose effect-expanded bounds intersect
/// the surface; items with an unknown extent are always kept so a visible
/// effect (e.g. a shadow cast into view) is never dropped. Returns the kept
/// items and the number culled.
#[must_use]
pub fn cull_items(
    items: &[DisplayItem],
    extents: &[EffectExtent],
    surface: Geometry,
) -> (Vec<DisplayItem>, usize) {
    let mut kept = Vec::new();
    let mut culled = 0usize;
    for (index, item) in items.iter().enumerate() {
        let extent = extents
            .get(index)
            .copied()
            .unwrap_or(EffectExtent::Margin(0.0));
        let Some(bounds) = item_bounds(item) else {
            // Non-painting markers do not affect pixels; keep clip state intact.
            kept.push(item.clone());
            continue;
        };
        let visible = match extent {
            EffectExtent::Unknown => true,
            EffectExtent::Margin(margin) => intersects(expand(bounds, margin.max(0.0)), surface),
        };
        if visible {
            kept.push(item.clone());
        } else {
            culled += 1;
        }
    }
    (kept, culled)
}

impl Rasterizer {
    fn draw_single_item(&mut self, item: &DisplayItem, cache: Option<&mut GeometryCache>) {
        match item {
            DisplayItem::Rect {
                rect,
                paint,
                transform,
                clip,
                ..
            } => {
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                self.fill_box(rect, transform, NodeKind::Rect, paint);
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::Ellipse {
                rect,
                paint,
                transform,
                clip,
                ..
            } => {
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                self.fill_box(rect, transform, NodeKind::Ellipse, paint);
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::GlyphInk {
                rect,
                paint,
                contours,
                transform,
                clip,
                ..
            } => {
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                let matrix = placement(rect, transform).unwrap_or(*transform);
                let moved = matrix != Transform::identity();
                self.fill_contours(contours, moved.then_some(&matrix), paint);
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::GlyphPaint {
                rect,
                cut,
                paint,
                surface,
                fill,
                outline,
                transform,
                clip,
                fx,
                ..
            } => {
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                let matrix = placement(rect, transform).unwrap_or(*transform);
                let letters = glyph_paint::Letters {
                    fill,
                    outline,
                    rect,
                    cut,
                    matrix: (matrix != Transform::identity()).then_some(&matrix),
                    shadows_only: self.shadows_only,
                };
                self.draw_letters(&letters, paint, surface, fx.as_deref());
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::Path {
                shape,
                paint,
                transform,
                clip,
                ..
            } => {
                let local_tess = match cache {
                    Some(c) => c.get_or_tessellate(shape),
                    None => std::sync::Arc::new(tessellate_local_shape(shape)),
                };
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                self.fill_contours(&local_tess.contours, Some(transform), paint);
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::Text { .. } => {
                // No placeholder quads. Outlines arrive as GlyphInk.
            }
            DisplayItem::Surface {
                rect,
                paint,
                kind,
                surface,
                transform,
                clip,
                image,
                fx,
                ..
            } => {
                if let Some(c) = clip {
                    self.push_clip(*c);
                }
                self.draw_surface(
                    rect,
                    paint,
                    *kind,
                    surface,
                    transform,
                    image.as_deref(),
                    fx.as_deref(),
                );
                if clip.is_some() {
                    self.pop_clip();
                }
            }
            DisplayItem::Clip { rect, .. } => {
                self.push_clip(*rect);
            }
            DisplayItem::Faded {
                opacity,
                mode,
                items,
                backdrop,
            } => self.draw_faded(*opacity, mode, items, backdrop.as_deref()),
            DisplayItem::Clipped { item, shapes } => {
                let outer = std::mem::replace(&mut self.clip_shapes, shapes.clone());
                self.draw_single_item(item, cache);
                self.clip_shapes = outer;
            }
            DisplayItem::TransformItem { .. } => {
                // applied inline per item above
            }
        }
    }

    /// Draw a display list into this buffer using the current clip stack.
    pub fn draw_items(&mut self, items: &[DisplayItem]) {
        for item in items {
            self.draw_single_item(item, None);
        }
    }

    /// Draw a display list reusing tessellated path geometry from `cache` (PF10).
    pub fn draw_items_cached(&mut self, items: &[DisplayItem], cache: &mut GeometryCache) {
        for item in items {
            self.draw_single_item(item, Some(cache));
        }
    }

    /// Zero the pixels inside a surface region (clamped to the buffer).
    pub fn clear_region(&mut self, region: Geometry) {
        let x0 = region.x.clamp(0.0, self.width as f32) as u32;
        let y0 = region.y.clamp(0.0, self.height as f32) as u32;
        let x1 = (region.x + region.width).clamp(0.0, self.width as f32) as u32;
        let y1 = (region.y + region.height).clamp(0.0, self.height as f32) as u32;
        for yy in y0..y1 {
            for xx in x0..x1 {
                let idx = ((yy * self.width + xx) * 4) as usize;
                self.buf[idx] = 0;
                self.buf[idx + 1] = 0;
                self.buf[idx + 2] = 0;
                self.buf[idx + 3] = 0;
            }
        }
    }

    /// Redraw only the given surface regions (PF07). Each region is cleared and
    /// the full display list is replayed clipped to that region, so the result
    /// is pixel-identical to a full redraw inside the regions and untouched
    /// outside. Returns the number of pixels cleared/redrawn.
    pub fn redraw_regions(&mut self, items: &[DisplayItem], regions: &[Geometry]) -> u64 {
        self.redraw_regions_inner(items, regions, None)
    }

    pub fn redraw_regions_with_cache(
        &mut self,
        items: &[DisplayItem],
        regions: &[Geometry],
        cache: &mut GeometryCache,
    ) -> u64 {
        self.redraw_regions_inner(items, regions, Some(cache))
    }

    fn redraw_regions_inner(
        &mut self,
        items: &[DisplayItem],
        regions: &[Geometry],
        mut cache: Option<&mut GeometryCache>,
    ) -> u64 {
        let mut pixels = 0u64;
        for region in regions {
            let x0 = region.x.clamp(0.0, self.width as f32) as u32;
            let y0 = region.y.clamp(0.0, self.height as f32) as u32;
            let x1 = (region.x + region.width).clamp(0.0, self.width as f32) as u32;
            let y1 = (region.y + region.height).clamp(0.0, self.height as f32) as u32;
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            let clamped = Geometry {
                x: x0 as f32,
                y: y0 as f32,
                width: (x1 - x0) as f32,
                height: (y1 - y0) as f32,
                rotation: 0.0,
            };
            self.clear_region(clamped);
            self.push_clip(clamped);
            match cache.as_deref_mut() {
                Some(c) => self.draw_items_cached(items, c),
                None => self.draw_items(items),
            }
            self.pop_clip();
            pixels += (x1 - x0) as u64 * (y1 - y0) as u64;
        }
        pixels
    }

    /// Borrow the raw RGBA buffer.
    #[must_use]
    pub fn as_raw(&self) -> &[u8] {
        &self.buf
    }
}

/// Hit test: return topmost item id containing point (respecting placement and clip).
pub fn hit_test(items: &[DisplayItem], px: f32, py: f32) -> Option<Id> {
    items.iter().rev().find_map(|item| hit_item(item, px, py))
}

fn hit_item(item: &DisplayItem, px: f32, py: f32) -> Option<Id> {
    let in_box = |kind: NodeKind, rect: &Geometry, transform: &Transform, surface: &NodeSurface| {
        let (x, y, bounds) = match placement(rect, transform) {
            Some(matrix) => {
                let Some(back) = matrix.inverse() else {
                    return false;
                };
                let (x, y) = back.point(px, py);
                (x, y, (rect.x, rect.y, rect.width, rect.height))
            }
            None => (
                px,
                py,
                transform.rect_bbox(rect.x, rect.y, rect.width, rect.height),
            ),
        };
        bounds.2 > 0.0
            && bounds.3 > 0.0
            && box_shape::BoxShape::of(kind, surface, bounds).contains(x, y)
    };
    let plain = NodeSurface::default();
    let (id, clip, inside) = match item {
        DisplayItem::Rect {
            rect,
            transform,
            id,
            clip,
            ..
        }
        | DisplayItem::Text {
            rect,
            transform,
            id,
            clip,
            ..
        }
        | DisplayItem::GlyphInk {
            rect,
            transform,
            id,
            clip,
            ..
        }
        | DisplayItem::GlyphPaint {
            rect,
            transform,
            id,
            clip,
            ..
        } => (id, clip, in_box(NodeKind::Rect, rect, transform, &plain)),
        DisplayItem::Ellipse {
            rect,
            transform,
            id,
            clip,
            ..
        } => (id, clip, in_box(NodeKind::Ellipse, rect, transform, &plain)),
        DisplayItem::Path {
            shape,
            transform,
            id,
            clip,
            ..
        } => {
            let tess = tessellate_local_shape(shape);
            let transformed = transform_contours(&tess.contours, transform);
            (id, clip, contours_hit_test(&transformed, px, py))
        }
        // A path node, rotated or not, hits on its fill or stroke, not on its box (ED31).
        DisplayItem::Surface {
            rect,
            paint,
            kind,
            surface,
            transform,
            id,
            clip,
            ..
        } => {
            let outlined = surface_path::has_path_geometry(surface)
                && lh_core::icons::drawing_box_of(surface).is_none();
            let inside = if outlined {
                let placement = surface_path::Placement {
                    rect: *rect,
                    transform: *transform,
                };
                surface_path::hit_shape(surface, paint, &placement)
                    .is_some_and(|shape| shape.contains(px, py))
            } else {
                in_box(*kind, rect, transform, surface)
            };
            (id, clip, inside)
        }
        DisplayItem::Clipped { item, shapes } => {
            return shapes
                .iter()
                .all(|shape| shape.contains(px, py))
                .then(|| hit_item(item, px, py))
                .flatten();
        }
        DisplayItem::Faded { items, .. } => return hit_test(items, px, py),
        DisplayItem::Clip { .. } | DisplayItem::TransformItem { .. } => return None,
    };
    (inside && clip_contains(*clip, px, py)).then(|| id.clone())
}

/// Export RGBA buffer to PNG bytes.
pub fn to_png(r: Rasterizer) -> Vec<u8> {
    let img = r.into_image();
    let mut buf = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut buf);
    img.write_to(&mut cursor, image::ImageFormat::Png).unwrap();
    buf
}

#[cfg(test)]
mod paint_fields_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_fill_respects_clip() {
        let mut r = Rasterizer::new(100, 100);
        r.fill_rect(
            10.0,
            10.0,
            80.0,
            80.0,
            &Paint::Solid {
                r: 255,
                g: 0,
                b: 0,
                a: 255,
            },
        );
        r.push_clip(Geometry {
            x: 30.0,
            y: 30.0,
            width: 40.0,
            height: 40.0,
            rotation: 0.0,
        });
        r.fill_rect(
            10.0,
            10.0,
            80.0,
            80.0,
            &Paint::Solid {
                r: 0,
                g: 255,
                b: 0,
                a: 255,
            },
        );
        r.pop_clip();
        // outside clip should still be red
        let idx = ((20 * 100 + 20) * 4) as usize;
        assert_eq!((r.buf[idx], r.buf[idx + 1], r.buf[idx + 2]), (255, 0, 0));
        // inside clip should be green
        let idx = ((50 * 100 + 50) * 4) as usize;
        assert_eq!((r.buf[idx], r.buf[idx + 1], r.buf[idx + 2]), (0, 255, 0));
    }

    #[test]
    fn hit_test_returns_topmost() {
        let items = vec![
            DisplayItem::Rect {
                id: Id::parse("a").unwrap(),
                rect: Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 100.0,
                    height: 100.0,
                    rotation: 0.0,
                },
                paint: Paint::None,
                transform: Transform::identity(),
                clip: None,
            },
            DisplayItem::Rect {
                id: Id::parse("b").unwrap(),
                rect: Geometry {
                    x: 50.0,
                    y: 50.0,
                    width: 100.0,
                    height: 100.0,
                    rotation: 0.0,
                },
                paint: Paint::None,
                transform: Transform::identity(),
                clip: None,
            },
        ];
        assert_eq!(hit_test(&items, 25.0, 25.0), Some(Id::parse("a").unwrap()));
        assert_eq!(hit_test(&items, 75.0, 75.0), Some(Id::parse("b").unwrap()));
        assert_eq!(hit_test(&items, 200.0, 200.0), None);
    }

    #[test]
    fn display_list_draws_by_stack_order_then_layer_order() {
        use lh_layout::{Box2d, LayoutResult, Overflow, ResolvedNode};
        use std::collections::BTreeMap;
        let node_json = |id: &str,
                         parent: Option<&str>,
                         children: Vec<&str>,
                         layout: serde_json::Value,
                         stack_order: Option<i64>| {
            let mut node = serde_json::json!({
                "id": id, "kind": "rect", "name": id, "parent_id": parent,
                "children": children, "visible": true, "locked": false,
                "geometry": {"x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0, "rotation": 0.0},
                "layout": layout, "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": 255, "g": 0, "b": 0, "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            });
            if let Some(order) = stack_order {
                node["stack_order"] = serde_json::json!(order);
            }
            node
        };
        let make = |stacking: Option<&str>, a_order: Option<i64>, b_order: Option<i64>| {
            let mut row = serde_json::json!({
                "gap": 0.0,
                "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0},
                "align": "start"
            });
            if let Some(stacking) = stacking {
                row["stacking"] = serde_json::json!(stacking);
            }
            let layout = serde_json::json!({ "row": row });
            let _ = layout;
            let doc: lh_core::Document = serde_json::from_value(serde_json::json!({
                "manifest": {
                    "format_version": 1, "document_id": "d", "project_id": "p", "title": "T",
                    "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
                    "pages": [{
                        "id": "p1", "name": "Page", "ordered_root_ids": ["frame"],
                        "nodes": [
                            node_json("frame", None, vec!["a", "b"], layout.clone(), None),
                            node_json("a", Some("frame"), vec![], serde_json::json!("none"), a_order),
                            node_json("b", Some("frame"), vec![], serde_json::json!("none"), b_order),
                        ]
                    }]
                },
                "tokens": [], "components": []
            }))
            .unwrap();
            let mut nodes = BTreeMap::new();
            for (id, x) in [("frame", 0.0), ("a", 0.0), ("b", 0.0)] {
                nodes.insert(
                    Id::parse(id).unwrap(),
                    ResolvedNode {
                        id: Id::parse(id).unwrap(),
                        box_: Box2d {
                            x,
                            y: 0.0,
                            width: 100.0,
                            height: 100.0,
                        },
                        overflow: Overflow::None,
                    },
                );
            }
            let result = LayoutResult {
                nodes,
                content_hash: 0,
                affected_count: 0,
                incremental: false,
                uncertain_full_count: 0,
                diagnostics: Vec::new(),
            };
            build_display_list(&doc, &result)
        };
        fn item_id(item: &DisplayItem) -> String {
            match item {
                DisplayItem::Rect { id, .. }
                | DisplayItem::Ellipse { id, .. }
                | DisplayItem::Surface { id, .. }
                | DisplayItem::Text { id, .. }
                | DisplayItem::Path { id, .. }
                | DisplayItem::GlyphInk { id, .. }
                | DisplayItem::GlyphPaint { id, .. } => id.as_str().to_string(),
                DisplayItem::Clipped { item, .. } => item_id(item),
                DisplayItem::Faded { items, .. } => items.last().map_or_default(item_id),
                DisplayItem::Clip { .. } | DisplayItem::TransformItem { .. } => String::new(),
            }
        }
        let ids = |items: &[DisplayItem]| -> Vec<String> { items.iter().map(item_id).collect() };
        // Layer order: a below b, so a click in the overlap takes b.
        let plain = make(None, None, None);
        assert_eq!(ids(&plain), vec!["frame", "a", "b"]);
        assert_eq!(hit_test(&plain, 75.0, 50.0), Some(Id::parse("b").unwrap()));
        // first_on_top turns the layer order round: a is on top.
        let first = make(Some("first_on_top"), None, None);
        assert_eq!(ids(&first), vec!["frame", "b", "a"]);
        assert_eq!(hit_test(&first, 75.0, 50.0), Some(Id::parse("a").unwrap()));
        // stack_order beats layer order, and first_on_top only turns the layer order.
        let stacked = make(None, None, Some(5));
        assert_eq!(ids(&stacked), vec!["frame", "a", "b"]);
        let stacked_first = make(Some("first_on_top"), Some(-2), None);
        assert_eq!(ids(&stacked_first), vec!["frame", "a", "b"]);
    }

    #[test]
    fn png_export_roundtrip() {
        let mut r = Rasterizer::new(10, 10);
        r.fill_rect(
            0.0,
            0.0,
            10.0,
            10.0,
            &Paint::Solid {
                r: 12,
                g: 34,
                b: 56,
                a: 255,
            },
        );
        let bytes = to_png(r);
        assert!(bytes.len() > 8);
        assert_eq!(&bytes[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]); // PNG signature
    }

    #[test]
    fn ellipse_covers_center_and_misses_box_corner() {
        let mut raster = Rasterizer::new(40, 40);
        raster.fill_box(
            &Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
            &Transform::identity(),
            NodeKind::Ellipse,
            &Paint::Solid {
                r: 10,
                g: 20,
                b: 30,
                a: 255,
            },
        );
        let center = ((20 * 40 + 20) * 4) as usize;
        assert_eq!(&raster.buf[center..center + 4], &[10, 20, 30, 255]);
        assert_eq!(&raster.buf[0..4], &[0, 0, 0, 0]);
        let items = vec![DisplayItem::Ellipse {
            id: Id::parse("disk").unwrap(),
            rect: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
            paint: Paint::None,
            transform: Transform::identity(),
            clip: None,
        }];
        assert_eq!(
            hit_test(&items, 20.0, 20.0),
            Some(Id::parse("disk").unwrap())
        );
        assert_eq!(hit_test(&items, 0.0, 0.0), None);
        assert_eq!(
            hit_test(&items, 20.0, 0.0),
            Some(Id::parse("disk").unwrap())
        );
    }

    #[test]
    fn glyph_outline_is_not_a_solid_quad() {
        let face = lh_text::pinned_font_face();
        let contours =
            lh_text::ink_contours(lh_text::PINNED_FONT_BYTES, &face, "O", 36.0, 48.0, 8.0, 8.0)
                .expect("shape O");
        assert!(contours.len() >= 2, "O needs an outer contour and a hole");
        let mut raster = Rasterizer::new(64, 64);
        raster.fill_contours(
            &contours,
            None,
            &Paint::Solid {
                r: 0,
                g: 0,
                b: 0,
                a: 255,
            },
        );
        let mut min_x = 64u32;
        let mut min_y = 64u32;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        let mut ink = 0u32;
        for y in 0..64 {
            for x in 0..64 {
                let idx = ((y * 64 + x) * 4) as usize;
                if raster.buf[idx + 3] == 255 {
                    ink += 1;
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
        assert!(ink > 20, "expected real outline coverage, got {ink}");
        let mid_x = (min_x + max_x) / 2;
        let mid_y = (min_y + max_y) / 2;
        let mid = ((mid_y * 64 + mid_x) * 4) as usize;
        assert_eq!(
            raster.buf[mid + 3],
            0,
            "counter of O at {mid_x},{mid_y} was filled; ink bbox {min_x},{min_y}-{max_x},{max_y}"
        );
    }

    /// Winding number of a contour around a point.
    fn winding(contour: &[(f32, f32)], x: f32, y: f32) -> i32 {
        let n = contour.len();
        if n < 3 {
            return 0;
        }
        let mut wind = 0;
        for index in 0..n {
            let (x0, y0) = contour[index];
            let (x1, y1) = contour[(index + 1) % n];
            let cross = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0);
            if y0 <= y {
                if y1 > y && cross > 0.0 {
                    wind += 1;
                }
            } else if y1 <= y && cross < 0.0 {
                wind -= 1;
            }
        }
        wind
    }

    /// Whether an edge comes near the pixel `x, y`.
    fn on_an_edge(contours: &[Vec<(f32, f32)>], x: u32, y: u32) -> bool {
        contours.iter().filter(|c| c.len() >= 3).any(|contour| {
            (0..contour.len()).any(|index| {
                let (a, b) = (contour[index], contour[(index + 1) % contour.len()]);
                (0..=400).any(|step| {
                    let t = step as f32 / 400.0;
                    let (px, py) = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
                    (px - x as f32 - 0.5).abs() < 0.7 && (py - y as f32 - 0.5).abs() < 0.7
                })
            })
        })
    }

    #[test]
    fn contours_fill_by_the_winding_number_and_a_part_is_painted_like_the_whole() {
        // Random closed contours: whole and half coordinates, level and doubled edges, crossing
        // outlines, parts outside the picture.
        let mut state = 0x9E37_79B9_7F4A_7C15_u64;
        let mut next = move |n: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % n
        };
        let (mut filled, mut soft) = (0, 0);
        for case in 0..200 {
            let contours: Vec<Vec<(f32, f32)>> = (0..1 + next(4))
                .map(|_| {
                    (0..2 + next(9))
                        .map(|_| {
                            let mut at = |size: u64| match case % 3 {
                                0 => next(size + 20) as f32 - 10.0,
                                1 => next(2 * size + 40) as f32 / 2.0 - 10.0,
                                _ => next(1000 * size) as f32 / 997.0 - 7.3,
                            };
                            (at(40), at(30))
                        })
                        .collect()
                })
                .collect();
            let items = vec![DisplayItem::GlyphInk {
                id: Id::parse("ink").unwrap(),
                rect: Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 40.0,
                    height: 30.0,
                    rotation: 0.0,
                },
                paint: Paint::Solid {
                    r: 200,
                    g: 40,
                    b: 90,
                    a: 128,
                },
                contours: std::sync::Arc::new(contours.clone()),
                transform: Transform::identity(),
                clip: None,
            }];
            let whole = rasterize(&items, 40, 30);
            for y in 0..30 {
                for x in 0..40 {
                    let alpha = whole.buf[((y * 40 + x) * 4 + 3) as usize];
                    soft += usize::from(alpha > 0 && alpha < 128);
                    if on_an_edge(&contours, x, y) {
                        continue;
                    }
                    let (cx, cy) = (x as f32 + 0.5, y as f32 + 0.5);
                    let wind: i32 = contours.iter().map(|c| winding(c, cx, cy)).sum();
                    assert_eq!(
                        alpha,
                        if wind == 0 { 0 } else { 128 },
                        "case {case} pixel {x},{y}: {contours:?}"
                    );
                    filled += usize::from(wind != 0);
                }
            }
            let mut again = Rasterizer::from_raw(40, 30, whole.buf.clone());
            let part = Geometry {
                x: 3.0,
                y: 2.0,
                width: 34.0,
                height: 27.0,
                rotation: 0.0,
            };
            again.redraw_regions(&items, &[part]);
            assert!(again.buf == whole.buf, "case {case}: {contours:?}");
        }
        assert!(filled > 5_000 && soft > 5_000, "{filled} {soft}");
    }

    #[test]
    fn a_view_shows_the_same_picture_enlarged() {
        // A page drawn four times as large is the page: the mean of 4 x 4 of its pixels is the pixel
        // of the small one.
        use lh_core::surface::{CornerRadii, ShadowEffect, StrokeAlign, StrokeLayer};
        let solid = |r: u8, g: u8, b: u8| Paint::Solid { r, g, b, a: 255 };
        let color = |r, g, b, a| lh_core::surface::Rgba { r, g, b, a };
        let rect = |x, y, width, height, rotation| Geometry {
            x,
            y,
            width,
            height,
            rotation,
        };
        let surface = NodeSurface {
            corners: Some(CornerRadii {
                radii: [9.0, 4.0, 0.0, 12.0],
                smooth: 0.0,
                proportion_lock: false,
            }),
            strokes: Some(vec![StrokeLayer {
                id: "s".into(),
                visible: true,
                thickness: 3.0,
                align: StrokeAlign::Inner,
                cap: "butt".into(),
                join: "miter".into(),
                dash: Vec::new(),
                color: color(20, 20, 90, 255),
                dash_fit: None,
                start_head: None,
                end_head: None,
                paint: None,
                sides: None,
                color_token: None,
                color_opacity: None,
                width_token: None,
            }]),
            shadows: Some(vec![ShadowEffect {
                behind: None,
                id: "d".into(),
                visible: true,
                kind: "outer".into(),
                blur: 8.0,
                spread: 1.0,
                offset_x: 2.0,
                offset_y: 4.0,
                color: color(0, 0, 0, 90),
                color_token: None,
                color_opacity: None,
            }]),
            ..NodeSurface::default()
        };
        let clip = ClipShape::of(rect(6.0, 5.0, 68.0, 50.0, 20.0), None).unwrap();
        let shape = |rotation: f32| DisplayItem::Surface {
            id: Id::parse("card").unwrap(),
            rect: rect(20.0, 15.0, 36.0, 26.0, rotation),
            paint: solid(240, 120, 40),
            kind: NodeKind::Frame,
            surface: surface.clone(),
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: None,
        };
        let items = vec![
            DisplayItem::Rect {
                id: Id::parse("page").unwrap(),
                rect: rect(0.0, 0.0, 80.0, 60.0, 0.0),
                paint: solid(250, 250, 245),
                transform: Transform::identity(),
                clip: None,
            },
            shape(0.0),
            DisplayItem::Clipped {
                item: Box::new(shape(33.0)),
                shapes: std::sync::Arc::from([clip]),
            },
            DisplayItem::Ellipse {
                id: Id::parse("dot").unwrap(),
                rect: rect(52.3, 40.1, 17.0, 11.0, 0.0),
                paint: solid(30, 160, 90),
                transform: Transform::identity(),
                clip: Some(rect(50.0, 38.0, 14.0, 20.0, 0.0)),
            },
        ];
        let small = rasterize(&items, 80, 60);
        let view = View {
            scale: 4.0,
            dx: 0.0,
            dy: 0.0,
        };
        let large = rasterize(&place_items(&items, &view), 320, 240);
        let (mut worst, mut total) = (0.0_f32, 0.0);
        for y in 0..60 {
            for x in 0..80 {
                for c in 0..4 {
                    let mut sum = 0.0;
                    for i in 0..16 {
                        let (lx, ly) = (x * 4 + i % 4, y * 4 + i / 4);
                        sum += f32::from(large.buf[(ly * 320 + lx) * 4 + c]);
                    }
                    let small = f32::from(small.buf[(y * 80 + x) * 4 + c]);
                    let off = (sum / 16.0 - small).abs();
                    worst = worst.max(off);
                    total += off;
                }
            }
        }
        let mean = total / (80.0 * 60.0 * 4.0);
        assert!(worst < 32.0 && mean < 0.4, "worst {worst}, mean {mean}");
        // A moved view is the same raster, cut out elsewhere.
        let moved = View {
            dx: -40.0,
            dy: -24.0,
            ..view
        };
        let cut = rasterize(&place_items(&items, &moved), 200, 150);
        for y in 0..150 {
            let from = ((y + 24) * 320 + 40) * 4;
            assert!(
                cut.buf[y * 800..(y + 1) * 800] == large.buf[from..from + 800],
                "row {y}"
            );
        }
    }

    #[test]
    fn fill_contours_half_open_clip_has_no_1px_bleed() {
        // Box [12, 36) x [152, 170) with a solid contour spanning [10, 42] x [150, 176]
        let contours = vec![vec![
            (10.0, 150.0),
            (42.0, 150.0),
            (42.0, 176.0),
            (10.0, 176.0),
        ]];
        let items = vec![DisplayItem::GlyphInk {
            id: Id::parse("clipped_text").unwrap(),
            rect: Geometry {
                x: 12.0,
                y: 152.0,
                width: 24.0,
                height: 18.0,
                rotation: 0.0,
            },
            paint: Paint::Solid {
                r: 15,
                g: 23,
                b: 42,
                a: 255,
            },
            contours: std::sync::Arc::new(contours),
            transform: Transform::identity(),
            clip: Some(Geometry {
                x: 12.0,
                y: 152.0,
                width: 24.0,
                height: 18.0,
                rotation: 0.0,
            }),
        }];
        let raster = rasterize(&items, 48, 180);
        for y in 148..178 {
            for x in 8..45 {
                let idx = ((y * 48 + x) * 4) as usize;
                let inside = (12..36).contains(&x) && (152..170).contains(&y);
                let expected = if inside {
                    [15, 23, 42, 255]
                } else {
                    [0, 0, 0, 0]
                };
                assert_eq!(
                    &raster.buf[idx..idx + 4],
                    &expected,
                    "pixel ({x}, {y}) mismatch"
                );
            }
        }
    }

    #[test]
    fn hit_test_respects_clip_and_half_open_boundary() {
        let clip = Geometry {
            x: 20.0,
            y: 20.0,
            width: 30.0,
            height: 20.0,
            rotation: 0.0,
        };
        let items = vec![
            DisplayItem::Rect {
                id: Id::parse("bg").unwrap(),
                rect: Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 100.0,
                    height: 100.0,
                    rotation: 0.0,
                },
                paint: Paint::None,
                transform: Transform::identity(),
                clip: None,
            },
            DisplayItem::Rect {
                id: Id::parse("child").unwrap(),
                rect: Geometry {
                    x: 30.0,
                    y: 25.0,
                    width: 40.0,
                    height: 30.0,
                    rotation: 0.0,
                },
                paint: Paint::None,
                transform: Transform::identity(),
                clip: Some(clip),
            },
        ];
        // Inside both clip and child -> hits child
        assert_eq!(
            hit_test(&items, 40.0, 30.0),
            Some(Id::parse("child").unwrap())
        );
        // Right at half-open right/bottom clip edge -> misses child, falls through to bg
        assert_eq!(hit_test(&items, 50.0, 30.0), Some(Id::parse("bg").unwrap()));
        assert_eq!(hit_test(&items, 40.0, 40.0), Some(Id::parse("bg").unwrap()));
        // Well outside clip -> misses child, hits bg
        assert_eq!(hit_test(&items, 60.0, 45.0), Some(Id::parse("bg").unwrap()));
    }

    #[test]
    fn nested_push_clip_intersects() {
        let mut r = Rasterizer::new(50, 50);
        r.push_clip(Geometry {
            x: 10.0,
            y: 10.0,
            width: 20.0,
            height: 20.0,
            rotation: 0.0,
        });
        r.push_clip(Geometry {
            x: 20.0,
            y: 20.0,
            width: 20.0,
            height: 20.0,
            rotation: 0.0,
        });
        r.fill_rect(
            0.0,
            0.0,
            50.0,
            50.0,
            &Paint::Solid {
                r: 1,
                g: 2,
                b: 3,
                a: 255,
            },
        );
        r.pop_clip();
        r.pop_clip();
        // Intersection is [20, 30) x [20, 30)
        let inside = ((25 * 50 + 25) * 4) as usize;
        assert_eq!(&r.buf[inside..inside + 4], &[1, 2, 3, 255]);
        let outer_only = ((15 * 50 + 15) * 4) as usize;
        assert_eq!(&r.buf[outer_only..outer_only + 4], &[0, 0, 0, 0]);
        let inner_only = ((35 * 50 + 35) * 4) as usize;
        assert_eq!(&r.buf[inner_only..inner_only + 4], &[0, 0, 0, 0]);
    }
}

#[cfg(test)]
mod pf07_pf08_tests {
    use super::*;

    fn rect(id: &str, x: f32, y: f32, w: f32, h: f32, r: u8, g: u8, b: u8) -> DisplayItem {
        DisplayItem::Rect {
            id: Id::parse(id).unwrap(),
            rect: Geometry {
                x,
                y,
                width: w,
                height: h,
                rotation: 0.0,
            },
            paint: Paint::Solid { r, g, b, a: 255 },
            transform: Transform::identity(),
            clip: None,
        }
    }

    fn surface(w: f32, h: f32) -> Geometry {
        Geometry {
            x: 0.0,
            y: 0.0,
            width: w,
            height: h,
            rotation: 0.0,
        }
    }

    /// A patterned (checkerboard) background plus a movable card.
    fn patterned_scene(card_x: f32, card_y: f32) -> Vec<DisplayItem> {
        let mut items = Vec::new();
        for row in 0..8 {
            for col in 0..8 {
                let dark = (row + col) % 2 == 0;
                let (r, g, b) = if dark { (40, 40, 40) } else { (200, 200, 200) };
                items.push(rect(
                    &format!("bg-{row}-{col}"),
                    col as f32 * 20.0,
                    row as f32 * 20.0,
                    20.0,
                    20.0,
                    r,
                    g,
                    b,
                ));
            }
        }
        items.push(rect("card", card_x, card_y, 40.0, 30.0, 220, 30, 30));
        items
    }

    #[test]
    fn pf07_dirty_redraw_equals_full_render_on_patterned_background() {
        let (w, h) = (160u32, 160u32);
        let before = patterned_scene(20.0, 20.0);
        let after = patterned_scene(90.0, 70.0);

        // Previous frame buffer, then refresh only the card's old+new bounds.
        let previous = rasterize(&before, w, h).into_image().into_raw();
        let mut raster = Rasterizer::from_raw(w, h, previous);
        let regions = vec![
            Geometry {
                x: 20.0,
                y: 20.0,
                width: 40.0,
                height: 30.0,
                rotation: 0.0,
            },
            Geometry {
                x: 90.0,
                y: 70.0,
                width: 40.0,
                height: 30.0,
                rotation: 0.0,
            },
        ];
        let pixels = raster.redraw_regions(&after, &regions);
        let dirty = raster.into_image().into_raw();

        let full = rasterize(&after, w, h).into_image().into_raw();
        assert_eq!(
            dirty, full,
            "dirty-rect render must equal full render pixel-for-pixel"
        );
        assert!(
            pixels > 0 && pixels < (w as u64 * h as u64),
            "redraw only part of the surface"
        );
    }

    #[test]
    fn pf07_dirty_redraw_with_effect_margin_equals_full_render() {
        let (w, h) = (120u32, 120u32);
        // A card with a shadow offset +8,+8 (margin expands the dirty region).
        let before = vec![
            rect("bg", 0.0, 0.0, 120.0, 120.0, 250, 250, 250),
            rect("shadow", 28.0, 28.0, 40.0, 30.0, 0, 0, 0),
            rect("card", 20.0, 20.0, 40.0, 30.0, 30, 90, 200),
        ];
        let after = vec![
            rect("bg", 0.0, 0.0, 120.0, 120.0, 250, 250, 250),
            rect("shadow", 68.0, 58.0, 40.0, 30.0, 0, 0, 0),
            rect("card", 60.0, 50.0, 40.0, 30.0, 30, 90, 200),
        ];
        let previous = rasterize(&before, w, h).into_image().into_raw();
        let mut raster = Rasterizer::from_raw(w, h, previous);
        // Old+new card bounds expanded by the 8px shadow margin.
        let regions = vec![
            Geometry {
                x: 12.0,
                y: 12.0,
                width: 56.0,
                height: 46.0,
                rotation: 0.0,
            },
            Geometry {
                x: 52.0,
                y: 42.0,
                width: 56.0,
                height: 46.0,
                rotation: 0.0,
            },
        ];
        raster.redraw_regions(&after, &regions);
        let dirty = raster.into_image().into_raw();
        let full = rasterize(&after, w, h).into_image().into_raw();
        assert_eq!(
            dirty, full,
            "shadow margin must be covered by the dirty region"
        );
    }

    #[test]
    fn pf08_culling_drops_offview_and_pixels_match_full_render() {
        let (w, h) = (100u32, 100u32);
        let mut items = vec![rect("visible", 10.0, 10.0, 30.0, 30.0, 200, 0, 0)];
        // 200 fully off-view nodes to the right and below.
        for i in 0..200 {
            items.push(rect(
                &format!("off-{i}"),
                500.0 + i as f32,
                500.0,
                10.0,
                10.0,
                0,
                200,
                0,
            ));
        }
        let extents = vec![EffectExtent::Margin(0.0); items.len()];
        let (kept, culled) = cull_items(&items, &extents, surface(w as f32, h as f32));
        assert_eq!(culled, 200);
        assert_eq!(kept.len(), 1);
        let culled_render = rasterize(&kept, w, h).into_image().into_raw();
        let full_render = rasterize(&items, w, h).into_image().into_raw();
        assert_eq!(
            culled_render, full_render,
            "culling must not change visible pixels"
        );
    }

    #[test]
    fn pf08_offview_shadow_caster_is_retained() {
        let (w, h) = (100u32, 100u32);
        // Caster box is off-view to the left, but its shadow reaches into view.
        let caster = rect("caster", -80.0, 20.0, 40.0, 40.0, 10, 10, 10);
        let shadow = rect("shadow", -10.0, 25.0, 60.0, 40.0, 0, 0, 0);
        let items = vec![caster, shadow];
        // Caster has a known 60px effect margin; shadow has its own bounds.
        let extents = vec![EffectExtent::Margin(60.0), EffectExtent::Margin(0.0)];
        let (kept, culled) = cull_items(&items, &extents, surface(w as f32, h as f32));
        assert_eq!(
            culled, 0,
            "off-view caster with a visible shadow must remain"
        );
        assert_eq!(kept.len(), 2);
        let rendered = rasterize(&kept, w, h).into_image().into_raw();
        // Shadow pixel inside the view is painted.
        let idx = ((30 * w + 20) * 4) as usize;
        assert_eq!(&rendered[idx..idx + 4], &[0, 0, 0, 255]);
    }

    #[test]
    fn pf08_unknown_extent_is_never_culled() {
        let (w, h) = (100u32, 100u32);
        let offview = rect("mystery", 5000.0, 5000.0, 10.0, 10.0, 1, 2, 3);
        let extents = vec![EffectExtent::Unknown];
        let (kept, culled) = cull_items(&[offview], &extents, surface(w as f32, h as f32));
        assert_eq!(culled, 0, "unknown effect extent must disable culling");
        assert_eq!(kept.len(), 1);
    }

    #[test]
    fn pf08_partially_visible_node_is_kept() {
        let (w, h) = (100u32, 100u32);
        let edge = rect("edge", 90.0, 90.0, 40.0, 40.0, 5, 5, 5);
        let extents = vec![EffectExtent::Margin(0.0)];
        let (kept, culled) = cull_items(&[edge], &extents, surface(w as f32, h as f32));
        assert_eq!(culled, 0);
        assert_eq!(kept.len(), 1);
    }

    fn curved_badge_shape(ctrl_x: f32) -> LocalVectorShape {
        LocalVectorShape::with_flatten_steps(
            vec![
                PathCommand::MoveTo { x: 4.0, y: 4.0 },
                PathCommand::QuadTo {
                    cx: ctrl_x,
                    cy: 2.0,
                    x: 36.0,
                    y: 4.0,
                },
                PathCommand::CubicTo {
                    c1x: 40.0,
                    c1y: 12.0,
                    c2x: 40.0,
                    c2y: 28.0,
                    x: 36.0,
                    y: 36.0,
                },
                PathCommand::LineTo { x: 4.0, y: 36.0 },
                PathCommand::Close,
            ],
            12,
        )
    }

    #[test]
    fn pf10_hundred_translations_reuse_tessellation_and_control_point_edit_rebuilds_once() {
        let shape = curved_badge_shape(20.0);
        let mut cache = GeometryCache::new(16);
        let paint = Paint::Solid {
            r: 40,
            g: 120,
            b: 220,
            a: 255,
        };

        for step in 0..100 {
            let item = DisplayItem::Path {
                id: Id::parse("badge").unwrap(),
                rect: shape.local_bounds(),
                shape: shape.clone(),
                paint: paint.clone(),
                transform: Transform::translate(step as f32 * 0.5, step as f32 * 0.25),
                clip: None,
            };
            let _raster = rasterize_cached(&[item], 128, 128, &mut cache);
        }

        let after_translations = cache.stats();
        assert_eq!(
            after_translations.tessellations, 1,
            "100 translations must build local curve once"
        );
        assert_eq!(after_translations.misses, 1);
        assert_eq!(after_translations.hits, 99);

        // Changing a single curve control point must trigger exactly one rebuild.
        let edited = curved_badge_shape(28.0);
        let edited_item = DisplayItem::Path {
            id: Id::parse("badge").unwrap(),
            rect: edited.local_bounds(),
            shape: edited,
            paint: paint.clone(),
            transform: Transform::translate(10.0, 10.0),
            clip: None,
        };
        let cached_out = rasterize_cached(std::slice::from_ref(&edited_item), 128, 128, &mut cache);
        let uncached_out = rasterize(&[edited_item], 128, 128);
        assert_eq!(cached_out.as_raw(), uncached_out.as_raw());

        let after_edit = cache.stats();
        assert_eq!(after_edit.tessellations, 2);
        assert_eq!(after_edit.misses, 2);
        assert_eq!(after_edit.hits, 99);
    }

    #[test]
    fn pf10_lru_eviction_negative_test_reproduces_byte_identical_raster() {
        let shape_a = curved_badge_shape(18.0);
        let shape_b = curved_badge_shape(24.0);
        let shape_c = curved_badge_shape(30.0);
        let paint = Paint::Solid {
            r: 220,
            g: 80,
            b: 40,
            a: 255,
        };
        let mut cache = GeometryCache::new(2);

        let item_a = DisplayItem::Path {
            id: Id::parse("a").unwrap(),
            rect: shape_a.local_bounds(),
            shape: shape_a.clone(),
            paint: paint.clone(),
            transform: Transform::translate(4.0, 6.0),
            clip: None,
        };
        let item_b = DisplayItem::Path {
            id: Id::parse("b").unwrap(),
            rect: shape_b.local_bounds(),
            shape: shape_b,
            paint: paint.clone(),
            transform: Transform::translate(20.0, 6.0),
            clip: None,
        };
        let item_c = DisplayItem::Path {
            id: Id::parse("c").unwrap(),
            rect: shape_c.local_bounds(),
            shape: shape_c,
            paint: paint.clone(),
            transform: Transform::translate(36.0, 6.0),
            clip: None,
        };

        let _ = rasterize_cached(std::slice::from_ref(&item_a), 96, 64, &mut cache);
        let _ = rasterize_cached(std::slice::from_ref(&item_b), 96, 64, &mut cache);
        // Touch item_c so item_a (LRU) is evicted.
        let _ = rasterize_cached(std::slice::from_ref(&item_c), 96, 64, &mut cache);
        let mid_stats = cache.stats();
        assert_eq!(mid_stats.evictions, 1);
        assert_eq!(mid_stats.entries, 2);

        // Re-drawing evicted shape A at a different translation must rebuild and match uncached byte-for-byte.
        let item_a_moved = DisplayItem::Path {
            id: Id::parse("a").unwrap(),
            rect: shape_a.local_bounds(),
            shape: shape_a,
            paint,
            transform: Transform::translate(14.0, 12.0),
            clip: None,
        };
        let cached_after_eviction =
            rasterize_cached(std::slice::from_ref(&item_a_moved), 96, 64, &mut cache);
        let uncached_baseline = rasterize(&[item_a_moved], 96, 64);

        assert_eq!(
            cached_after_eviction.as_raw(),
            uncached_baseline.as_raw(),
            "post-eviction rasterized RGBA must be byte-identical to uncached"
        );
        let final_stats = cache.stats();
        assert_eq!(final_stats.evictions, 2);
        assert_eq!(final_stats.tessellations, 4);
    }
}
