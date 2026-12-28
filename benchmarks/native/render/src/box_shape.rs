//! Shape of a node box (rectangle with corner radii, or ellipse): grown and shrunk copies for
//! strokes and shadows, soft shadow coverage, and shaped clips.

use crate::{Transform, View};
use lh_core::surface::{NodeSurface, Rgba, resolve_corner_radii, smooth_rounded_rect_contains};
use lh_core::{Geometry, NodeKind};
use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

/// A box shape in the node's own upright frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct BoxShape {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub radii: [f32; 4],
    pub smooth: f32,
    pub ellipse: bool,
}

/// Radius of a corner moved outwards by `spread`. A sharp corner stays sharp and a small radius
/// grows less than the spread, as CSS defines it for `box-shadow`, so there is no jump between them.
fn grown_radius(radius: f32, spread: f32) -> f32 {
    if radius <= 0.0 {
        0.0
    } else if radius >= spread {
        radius + spread
    } else {
        radius + spread * (1.0 + (radius / spread - 1.0).powi(3))
    }
}

impl BoxShape {
    pub fn of(kind: NodeKind, surface: &NodeSurface, (x, y, w, h): (f32, f32, f32, f32)) -> Self {
        let corners = surface
            .corners
            .as_ref()
            .filter(|_| kind != NodeKind::Ellipse);
        Self {
            x,
            y,
            w,
            h,
            radii: corners.map_or([0.0; 4], |c| resolve_corner_radii(w, h, c).0),
            smooth: corners.map_or(0.0, |c| c.smooth),
            ellipse: kind == NodeKind::Ellipse,
        }
    }

    /// Whether any part of the outline is curved.
    pub fn is_round(&self) -> bool {
        self.ellipse || self.radii.iter().any(|r| *r > 0.0)
    }

    pub fn contains(&self, px: f32, py: f32) -> bool {
        if self.ellipse {
            crate::surface_paint::ellipse_contains(self.x, self.y, self.w, self.h, px, py)
        } else {
            smooth_rounded_rect_contains(
                self.x,
                self.y,
                self.w,
                self.h,
                self.radii,
                self.smooth,
                px,
                py,
            )
        }
    }

    /// The shape made ready to say how much of a pixel it covers; a canvas pixel is `unit` long in
    /// the frame of the shape.
    pub fn cover(&self, unit: f32) -> Cover {
        let (extents, exponent) = self.corner_curve();
        Cover {
            shape: *self,
            extents,
            exponent,
            unit,
        }
    }

    /// The shape with every edge moved outwards by `by` px (inwards when negative).
    pub fn grown(&self, by: f32) -> Self {
        let radii = if by >= 0.0 {
            self.radii.map(|r| grown_radius(r, by))
        } else {
            self.radii.map(|r| (r + by).max(0.0))
        };
        Self {
            x: self.x - by,
            y: self.y - by,
            w: (self.w + 2.0 * by).max(0.0),
            h: (self.h + 2.0 * by).max(0.0),
            radii,
            ..*self
        }
    }

    pub fn moved(&self, dx: f32, dy: f32) -> Self {
        Self {
            x: self.x + dx,
            y: self.y + dy,
            ..*self
        }
    }

    /// Extent and exponent of the corner curves, as `smooth_rounded_rect_contains` draws them.
    pub(crate) fn corner_curve(&self) -> ([f32; 4], f32) {
        let smooth = self.smooth.clamp(0.0, 1.0);
        let extents = self.radii.map(|r| r * (1.0 + smooth));
        let [tl, tr, br, bl] = extents;
        let mut scale = 1.0_f32;
        for (sum, span) in [
            (tl + tr, self.w),
            (bl + br, self.w),
            (tl + bl, self.h),
            (tr + br, self.h),
        ] {
            if sum > span && sum > 0.0 {
                scale = scale.min(span / sum);
            }
        }
        (extents.map(|e| e * scale), 2.0 + 2.0 * smooth)
    }

    /// Left and right edge of the shape at height `y`, which lies inside the shape's box.
    fn span(&self, y: f32) -> (f32, f32) {
        let (top, bottom) = (y - self.y, self.y + self.h - y);
        if self.ellipse {
            let ry = self.h * 0.5;
            let t = if ry > 0.0 { (top - ry) / ry } else { 0.0 };
            let half = self.w * 0.5 * (1.0 - t * t).max(0.0).sqrt();
            let cx = self.x + self.w * 0.5;
            return (cx - half, cx + half);
        }
        let ([tl, tr, br, bl], exponent) = self.corner_curve();
        let inset = |extent: f32, edge: f32| {
            if extent <= 0.0 || edge >= extent {
                return 0.0;
            }
            let t = ((extent - edge) / extent).clamp(0.0, 1.0);
            extent * (1.0 - (1.0 - t.powf(exponent)).max(0.0).powf(1.0 / exponent))
        };
        (
            self.x + inset(tl, top).max(inset(bl, bottom)),
            self.x + self.w - inset(tr, top).max(inset(br, bottom)),
        )
    }

    /// The shape cut into horizontal strips `(y0, y1, left, right)`: one for the straight middle,
    /// others at most 1 px high.
    fn strips(&self) -> Vec<(f32, f32, f32, f32)> {
        if self.w <= 0.0 || self.h <= 0.0 {
            return Vec::new();
        }
        let (top, bottom) = if self.ellipse {
            (self.h, 0.0)
        } else {
            let ([tl, tr, br, bl], _) = self.corner_curve();
            (tl.max(tr), bl.max(br))
        };
        let end = self.y + self.h;
        let zones = if top + bottom >= self.h {
            vec![(self.y, end, true)]
        } else {
            vec![
                (self.y, self.y + top, true),
                (self.y + top, end - bottom, false),
                (end - bottom, end, true),
            ]
        };
        let mut strips = Vec::new();
        for (y0, y1, curved) in zones {
            if y1 <= y0 {
                continue;
            }
            let count = if curved { (y1 - y0).ceil() } else { 1.0 };
            for i in 0..count as usize {
                let a = y0 + (y1 - y0) * i as f32 / count;
                let b = y0 + (y1 - y0) * (i + 1) as f32 / count;
                let (left, right) = self.span((a + b) * 0.5);
                strips.push((a, b, left, right));
            }
        }
        strips
    }
}

/// Part of the pixel `unit` long around `at` that lies in the stretch of `size` from `from`.
#[inline]
pub(crate) fn overlap(at: f32, unit: f32, from: f32, size: f32) -> f32 {
    let half = unit * 0.5;
    (((at + half).min(from + size) - (at - half).max(from)) / unit).clamp(0.0, 1.0)
}

/// How much of a pixel a [`BoxShape`] covers: exact along straight edges, by the distance to the
/// curve in a round corner.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Cover {
    pub shape: BoxShape,
    /// Extent of every corner curve, and its exponent.
    extents: [f32; 4],
    exponent: f32,
    unit: f32,
}

impl Cover {
    /// Coverage `0..=1` of the pixel with its centre at `px, py`.
    pub fn at(&self, px: f32, py: f32) -> f32 {
        let s = &self.shape;
        let flat = overlap(px, self.unit, s.x, s.w) * overlap(py, self.unit, s.y, s.h);
        if flat <= 0.0 {
            return 0.0;
        }
        match self.beyond_corner(px - s.x, py - s.y) {
            Some(beyond) => flat.min((0.5 - beyond / self.unit).clamp(0.0, 1.0)),
            None => flat,
        }
    }

    /// Distance of a point beyond the corner curve next to it (negative inside), or `None` when the
    /// point is beside a straight edge. First order in the distance, which is enough near the curve.
    fn beyond_corner(&self, lx: f32, ly: f32) -> Option<f32> {
        let (w, h) = (self.shape.w, self.shape.h);
        // Distance inwards from the corner of the curve's box, and the extent of that box.
        let (ax, ay, ex, ey) = if self.shape.ellipse {
            let (rx, ry) = (w * 0.5, h * 0.5);
            ((lx - rx).abs(), (ly - ry).abs(), rx, ry)
        } else {
            let [tl, tr, br, bl] = self.extents;
            if lx < tl && ly < tl {
                (tl - lx, tl - ly, tl, tl)
            } else if lx > w - tr && ly < tr {
                (lx - (w - tr), tr - ly, tr, tr)
            } else if lx > w - br && ly > h - br {
                (lx - (w - br), ly - (h - br), br, br)
            } else if lx < bl && ly > h - bl {
                (bl - lx, ly - (h - bl), bl, bl)
            } else {
                return None;
            }
        };
        let (u, v) = (ax / ex, ay / ey);
        let n = self.exponent;
        // `norm` is 1 on the curve and grows evenly outwards; `slope` is how fast it grows.
        let (norm, slope) = if n == 2.0 {
            let norm = (u * u + v * v).sqrt();
            let (du, dv) = (u / ex, v / ey);
            (norm, (du * du + dv * dv).sqrt() / norm)
        } else {
            let norm = (u.powf(n) + v.powf(n)).powf(1.0 / n);
            let (du, dv) = (u.powf(n - 1.0) / ex, v.powf(n - 1.0) / ey);
            (norm, (du * du + dv * dv).sqrt() * norm.powf(1.0 - n))
        };
        // The very middle of an ellipse is as far inside as it gets.
        Some(if norm > 0.0 && slope > 0.0 {
            (norm - 1.0) / slope
        } else {
            f32::NEG_INFINITY
        })
    }

    /// The part `from..to` of the pixel row with its middle at `y` that is covered whole, for a shape
    /// in canvas px. Pixels beside it can be covered as well. Empty (`from >= to`) when nothing is known.
    pub fn whole_span(&self, y: f32) -> (f32, f32) {
        let s = &self.shape;
        let (above, below) = (y - 0.5 - s.y, s.y + s.h - y - 0.5);
        if above < 0.0 || below < 0.0 {
            return (0.0, 0.0);
        }
        if s.ellipse {
            let ry = s.h * 0.5;
            let t = (ry - above).abs().max((ry - below).abs()) / ry;
            let half = s.w * 0.5 * (1.0 - t * t).max(0.0).sqrt() - 1.0;
            let middle = s.x + s.w * 0.5;
            return (middle - half, middle + half);
        }
        let [tl, tr, br, bl] = self.extents;
        let reach = |top: f32, bottom: f32| {
            let top = if above < top { top } else { 0.0 };
            top.max(if below < bottom { bottom } else { 0.0 })
        };
        (s.x + reach(tl, bl), s.x + s.w - reach(tr, br))
    }
}

/// The whole pixels of `x0..x1` within `from..to`; empty at `x1` when there are none.
pub(crate) fn whole_pixels((from, to): (f32, f32), (x0, x1): (u32, u32)) -> (u32, u32) {
    let from = (from.ceil().max(0.0) as u32).max(x0);
    let to = (to.floor().max(0.0) as u32).min(x1);
    if from < to { (from, to) } else { (x1, x1) }
}

/// Standard deviations after which a Gaussian edge counts as fully in or out.
const REACH: f32 = 3.0;

/// How far beyond the shadow shape a shadow with `blur` still has ink, in px.
#[must_use]
pub(crate) fn blur_reach(blur: f32) -> f32 {
    if blur > 0.0 {
        (blur * 0.5 * REACH).ceil()
    } else {
        0.0
    }
}

/// Gaussian edge: 0 far below zero, 1 far above, `t` in standard deviations.
fn gauss_step(t: f32) -> f32 {
    if t <= -REACH {
        return 0.0;
    }
    if t >= REACH {
        return 1.0;
    }
    // Abramowitz and Stegun 7.1.27 for erf; error below 5e-4, a tenth of a colour step.
    let z = t.abs() * std::f32::consts::FRAC_1_SQRT_2;
    let d = 1.0 + z * (0.278_393 + z * (0.230_389 + z * (0.000_972 + z * 0.078_108)));
    let erf = 1.0 - 1.0 / (d * d * d * d);
    0.5 + 0.5 * erf.copysign(t)
}

/// Coverage of a shape blurred with a Gaussian of `blur / 2` standard deviation (the CSS shadow
/// blur) at the pixel centres of a grid.
///
/// The blur of one strip is a product of a horizontal and a vertical edge pair, so each pixel is a
/// sum over the strips near it. The value of a pixel does not depend on which other pixels are
/// asked for, so a partial redraw paints exactly what a full one paints.
struct Coverage {
    x0: i32,
    y0: i32,
    cols: usize,
    strips: usize,
    /// `strips` values per column.
    across: Vec<f32>,
    /// First strip and weights of every row.
    down: Vec<(usize, Vec<f32>)>,
    /// Rows already summed; empty for a grid that is not kept.
    rows: Vec<OnceCell<Box<[f32]>>>,
}

impl Coverage {
    /// Prepare the columns `x0..x1` and rows `y0..y1` (pixel indexes).
    fn new(shape: &BoxShape, blur: f32, (x0, y0, x1, y1): PixelArea, keep_rows: bool) -> Self {
        let sigma = (blur * 0.5).max(0.1);
        let strips = shape.strips();
        let step = |from: f32, to: f32| gauss_step((to - from) / sigma);
        let cols = (x1 - x0).max(0) as usize;
        let mut across = Vec::with_capacity(cols * strips.len());
        for col in 0..cols {
            let cx = (x0 + col as i32) as f32 + 0.5;
            for (_, _, left, right) in &strips {
                across.push(step(*left, cx) - step(*right, cx));
            }
        }
        let reach = sigma * REACH;
        let down: Vec<_> = (y0..y1.max(y0))
            .map(|row| {
                let cy = row as f32 + 0.5;
                let first = strips.partition_point(|s| s.1 < cy - reach);
                let weights = strips[first..]
                    .iter()
                    .take_while(|s| s.0 <= cy + reach)
                    .map(|(a, b, _, _)| step(*a, cy) - step(*b, cy))
                    .collect();
                (first, weights)
            })
            .collect();
        let rows = vec![OnceCell::new(); if keep_rows { down.len() } else { 0 }];
        Self {
            x0,
            y0,
            cols,
            strips: strips.len(),
            across,
            down,
            rows,
        }
    }

    fn sum(&self, col: usize, row: usize) -> f32 {
        let (first, weights) = &self.down[row];
        self.across[col * self.strips + first..]
            .iter()
            .zip(weights)
            .map(|(a, b)| a * b)
            .sum()
    }

    fn at(&self, px: i32, py: i32) -> f32 {
        let (Ok(col), Ok(row)) = (usize::try_from(px - self.x0), usize::try_from(py - self.y0))
        else {
            return 0.0;
        };
        if col >= self.cols || row >= self.down.len() {
            return 0.0;
        }
        self.kept_row(row)
            .map_or_else(|| self.sum(col, row), |values| values[col])
    }

    fn kept_row(&self, row: usize) -> Option<&[f32]> {
        let sum = || (0..self.cols).map(|col| self.sum(col, row)).collect();
        self.rows.get(row).map(|kept| &**kept.get_or_init(sum))
    }
}

type PixelArea = (i32, i32, i32, i32);

/// The largest grid that is kept for the next shape of the same form, in pixels.
const KEEP_PIXELS: i32 = 256 * 256;
/// Pixels in all kept grids together (4 bytes each). Beyond it they are all dropped.
const KEEP_TOTAL: i32 = 1 << 20;

/// Kept grids by the bits of the shape (its corner counted from its first pixel) and the blur.
#[derive(Default)]
struct Kept {
    grids: HashMap<[u32; 11], Rc<Coverage>>,
    pixels: i32,
}

thread_local! {
    static KEPT: RefCell<Kept> = RefCell::default();
}

/// The [`Coverage`] of a shape on the page. The grid is counted from the pixel the shape begins in,
/// so shapes that differ only by whole pixels have the same values and small ones share one grid.
pub(crate) struct SoftShape {
    origin: (i32, i32),
    grid: Rc<Coverage>,
}

impl SoftShape {
    /// Prepare the columns `x0..x1` and rows `y0..y1` (pixel indexes) at least.
    pub fn new(shape: &BoxShape, blur: f32, (x0, y0, x1, y1): PixelArea) -> Self {
        let origin = (shape.x.floor(), shape.y.floor());
        let local = shape.moved(-origin.0, -origin.1);
        let origin = (origin.0 as i32, origin.1 as i32);
        let reach = blur_reach(blur) as i32 + 1;
        let end = |at: f32, size: f32| ((at + size).ceil() as i32).saturating_add(reach);
        let whole = (-reach, -reach, end(local.x, local.w), end(local.y, local.h));
        let pixels = (whole.2 + reach).saturating_mul(whole.3 + reach);
        let grid = if pixels > KEEP_PIXELS {
            let area = (x0 - origin.0, y0 - origin.1, x1 - origin.0, y1 - origin.1);
            Rc::new(Coverage::new(&local, blur, area, false))
        } else {
            let [a, b, c, d] = local.radii;
            let form = [
                local.x,
                local.y,
                local.w,
                local.h,
                a,
                b,
                c,
                d,
                local.smooth,
                blur,
            ];
            let mut key = [u32::from(local.ellipse); 11];
            for (slot, value) in key.iter_mut().zip(form) {
                *slot = value.to_bits();
            }
            KEPT.with_borrow_mut(|kept| {
                if let Some(grid) = kept.grids.get(&key) {
                    return Rc::clone(grid);
                }
                if kept.pixels + pixels > KEEP_TOTAL {
                    *kept = Kept::default();
                }
                let grid = Rc::new(Coverage::new(&local, blur, whole, true));
                kept.pixels += pixels;
                kept.grids.insert(key, Rc::clone(&grid));
                grid
            })
        };
        Self { origin, grid }
    }

    /// Coverage 0..=1 at the centre of a pixel.
    pub fn at(&self, px: i32, py: i32) -> f32 {
        self.grid.at(px - self.origin.0, py - self.origin.1)
    }

    /// The coverage of the row `py` and the pixel it begins at, when the grid is a kept one. There is
    /// no ink beside it.
    pub fn row(&self, py: i32) -> Option<(i32, &[f32])> {
        let row = usize::try_from(py - self.origin.1 - self.grid.y0).ok()?;
        let values = self.grid.kept_row(row)?;
        Some((self.origin.0 + self.grid.x0, values))
    }

    /// Coverage 0..=1 at a point; between pixel centres (a rotated layer) it is interpolated.
    pub fn sample(&self, x: f32, y: f32) -> f32 {
        let (fx, fy) = (x - 0.5, y - 0.5);
        let (cx, cy) = (fx.floor(), fy.floor());
        let (tx, ty) = (fx - cx, fy - cy);
        let (cx, cy) = (cx as i32, cy as i32);
        if tx == 0.0 && ty == 0.0 {
            return self.at(cx, cy);
        }
        let row = |y: i32| self.at(cx, y) * (1.0 - tx) + self.at(cx + 1, y) * tx;
        row(cy) * (1.0 - ty) + row(cy + 1) * ty
    }
}

/// One clip that a plain upright rectangle cannot express: a frame with round corners or a rotated
/// frame. `rect` is the placed box, `rect.rotation` degrees about its centre.
#[derive(Debug, Clone, PartialEq)]
pub struct ClipShape {
    cover: Cover,
    to_local: Option<Transform>,
}

impl ClipShape {
    /// The shape of the clip in its own frame, and the way from there to the page.
    pub(crate) fn parts(&self) -> (&BoxShape, Option<Transform>) {
        let to_page = self.to_local.as_ref().and_then(Transform::inverse);
        (&self.cover.shape, to_page)
    }

    /// The clip of a frame, or `None` when the upright box is all there is to it.
    #[must_use]
    pub fn of(rect: Geometry, surface: Option<&NodeSurface>) -> Option<Self> {
        let default = NodeSurface::default();
        let shape = BoxShape::of(
            NodeKind::Frame,
            surface.unwrap_or(&default),
            (rect.x, rect.y, rect.width, rect.height),
        );
        let to_local = crate::placement(&rect, &Transform::identity()).and_then(|m| m.inverse());
        (shape.is_round() || to_local.is_some()).then_some(Self {
            cover: shape.cover(1.0),
            to_local,
        })
    }

    /// The clip as `view` shows it.
    #[must_use]
    pub(crate) fn placed(&self, view: &View) -> Self {
        let shape = self.cover.shape;
        let place = view.transform();
        Self {
            cover: BoxShape {
                x: shape.x * view.scale + view.dx,
                y: shape.y * view.scale + view.dy,
                w: shape.w * view.scale,
                h: shape.h * view.scale,
                radii: shape.radii.map(|r| r * view.scale),
                ..shape
            }
            .cover(1.0),
            to_local: self
                .to_local
                .as_ref()
                .zip(place.inverse())
                .map(|(back, unplace)| unplace.then(back).then(&place)),
        }
    }

    #[must_use]
    pub fn contains(&self, px: f32, py: f32) -> bool {
        let (x, y) = self.to_local.as_ref().map_or((px, py), |m| m.point(px, py));
        self.cover.shape.contains(x, y)
    }

    /// The part of the pixel row with its middle at `y` that is let through whole, as
    /// [`Cover::whole_span`]; nothing is known about the rows of a turned clip.
    fn whole_span(&self, y: f32) -> (f32, f32) {
        if self.to_local.is_some() {
            return (0.0, 0.0);
        }
        self.cover.whole_span(y)
    }

    /// Coverage `0..=1` of the pixel with its centre at `px, py`.
    fn cover(&self, px: f32, py: f32) -> f32 {
        let (x, y) = self.to_local.as_ref().map_or((px, py), |m| m.point(px, py));
        self.cover.at(x, y)
    }
}

/// The active clip while painting: an upright rectangle plus shaped clips.
#[derive(Debug, Clone, Copy, Default)]
pub struct Clip<'a> {
    pub rect: Option<Geometry>,
    pub shapes: &'a [ClipShape],
    /// Paint every visible colour opaque: a boolean or a vector mask needs the outline of its
    /// sources, not how see-through they are.
    pub outline: bool,
    /// Of a path, draw the shadows without its fills and strokes, see
    /// [`crate::Rasterizer::only_shadows`].
    pub shadows_only: bool,
}

impl Clip<'_> {
    /// Part `0..=1` of the pixel with its centre at `cx, cy` that the clip lets through. Of clips that
    /// cut the same pixel the narrowest counts, because their edges mostly lie on each other.
    #[inline]
    #[must_use]
    pub fn cover(&self, cx: f32, cy: f32) -> f32 {
        let mut cover = self.rect.map_or(1.0, |c| {
            overlap(cx, 1.0, c.x, c.width) * overlap(cy, 1.0, c.y, c.height)
        });
        for shape in self.shapes {
            if cover <= 0.0 {
                break;
            }
            cover = cover.min(shape.cover(cx, cy));
        }
        cover
    }

    /// The colour as the clip wants it painted.
    #[inline]
    pub(crate) fn ink(&self, color: Rgba) -> Rgba {
        Rgba {
            a: if self.outline && color.a > 0 {
                255
            } else {
                color.a
            },
            ..color
        }
    }

    /// The pixels of `x0..x1` that are let through whole in the row with its middle at `cy`: one run,
    /// empty at `x1` when none are known.
    pub(crate) fn whole_run(&self, cy: f32, (x0, x1): (u32, u32)) -> (u32, u32) {
        let (mut from, mut to) = (0.0_f32, f32::INFINITY);
        if let Some(c) = self.rect {
            if cy - 0.5 < c.y || cy + 0.5 > c.y + c.height {
                return (x1, x1);
            }
            (from, to) = (c.x, c.x + c.width);
        }
        for shape in self.shapes {
            let span = shape.whole_span(cy);
            (from, to) = (from.max(span.0), to.min(span.1));
        }
        whole_pixels((from, to), (x0, x1))
    }

    /// The pixel range `x0..x1`, `y0..y1` cut down to what the rectangle can let through.
    #[must_use]
    pub(crate) fn limit(&self, (x0, y0, x1, y1): (u32, u32, u32, u32)) -> (u32, u32, u32, u32) {
        let Some(c) = self.rect else {
            return (x0, y0, x1, y1);
        };
        let low = |v: f32| v.floor().max(0.0) as u32;
        let high = |v: f32| v.ceil().max(0.0) as u32;
        (
            x0.max(low(c.x)),
            y0.max(low(c.y)),
            x1.min(high(c.x + c.width)),
            y1.min(high(c.y + c.height)),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rounded(radius: f32) -> BoxShape {
        BoxShape {
            x: 20.0,
            y: 20.0,
            w: 60.0,
            h: 40.0,
            radii: [radius; 4],
            smooth: 0.0,
            ellipse: false,
        }
    }

    /// Reference: the shape sampled on a fine grid and summed with the Gaussian weights directly.
    fn brute(shape: &BoxShape, sigma: f32, px: f32, py: f32) -> f32 {
        let (mut sum, mut total) = (0.0_f64, 0.0_f64);
        let step = 0.25_f32;
        let n = (4.0 * sigma / step) as i32;
        for j in -n..=n {
            for i in -n..=n {
                let (dx, dy) = ((i as f32 + 0.5) * step, (j as f32 + 0.5) * step);
                let weight = f64::from((-(dx * dx + dy * dy) / (2.0 * sigma * sigma)).exp());
                total += weight;
                if shape.contains(px + dx, py + dy) {
                    sum += weight;
                }
            }
        }
        (sum / total) as f32
    }

    #[test]
    fn soft_shape_is_the_gaussian_blur_of_the_shape() {
        let ellipse = BoxShape {
            ellipse: true,
            ..rounded(0.0)
        };
        for shape in [rounded(0.0), rounded(12.0), ellipse] {
            let soft = SoftShape::new(&shape, 10.0, (0, 0, 100, 80));
            for (x, y) in [
                (20, 20),
                (18, 40),
                (50, 18),
                (24, 24),
                (50, 40),
                (84, 62),
                (5, 5),
            ] {
                let (cx, cy) = (x as f32 + 0.5, y as f32 + 0.5);
                let (got, want) = (soft.sample(cx, cy), brute(&shape, 5.0, cx, cy));
                assert!(
                    (got - want).abs() < 0.01,
                    "{shape:?} at {x},{y}: {got} instead of {want}"
                );
            }
        }
    }

    #[test]
    fn coverage_is_the_area_of_the_shape_in_the_pixel() {
        let lopsided = BoxShape {
            radii: [14.0, 3.0, 8.0, 0.0],
            ..rounded(0.0)
        };
        let shapes = [
            rounded(0.0),
            rounded(12.0),
            rounded(12.0).moved(0.4, 0.7),
            lopsided,
            BoxShape {
                smooth: 0.6,
                ..lopsided
            },
            rounded(20.0),
            BoxShape {
                ellipse: true,
                ..lopsided
            },
        ];
        for shape in shapes {
            let cover = shape.cover(1.0);
            for y in 0..80 {
                let cy = y as f32 + 0.5;
                let (from, to) = cover.whole_span(cy);
                for x in 0..100 {
                    let cx = x as f32 + 0.5;
                    let hits = (0..32 * 32).filter(|i| {
                        let (i, j) = ((i % 32) as f32 + 0.5, (i / 32) as f32 + 0.5);
                        shape.contains(x as f32 + i / 32.0, y as f32 + j / 32.0)
                    });
                    let (found, wanted) = (cover.at(cx, cy), hits.count() as f32 / 1024.0);
                    assert!(
                        (found - wanted).abs() < 0.08,
                        "{shape:?} at {x},{y}: {found} instead of {wanted}"
                    );
                    if x as f32 >= from && (x + 1) as f32 <= to {
                        assert!(found > 0.999, "{shape:?} at {x},{y}: {found} in the span");
                    }
                }
            }
        }
        assert_eq!(rounded(12.0).cover(1.0).whole_span(40.5), (20.0, 80.0));
        assert_eq!(rounded(12.0).cover(1.0).whole_span(21.5), (32.0, 68.0));
        assert_eq!(rounded(12.0).cover(1.0).whole_span(19.5), (0.0, 0.0));
    }

    #[test]
    fn a_clip_seen_through_a_view_is_the_same_clip_larger_and_moved() {
        let rect = Geometry {
            x: 40.0,
            y: 40.0,
            width: 40.0,
            height: 10.0,
            rotation: 30.0,
        };
        let view = View {
            scale: 2.5,
            dx: -31.0,
            dy: 7.0,
        };
        let clip = ClipShape::of(rect, None).expect("rotated clip");
        let shown = clip.placed(&view);
        for (x, y) in [
            (60.0, 45.0),
            (45.0, 38.0),
            (45.0, 46.0),
            (75.0, 54.0),
            (75.0, 44.0),
        ] {
            let (vx, vy) = (x * 2.5 - 31.0, y * 2.5 + 7.0);
            assert_eq!(clip.contains(x, y), shown.contains(vx, vy), "{x},{y}");
        }
    }

    #[test]
    fn a_part_of_the_grid_has_the_values_of_the_whole_grid() {
        // A small shape shares one kept grid; a large one prepares only the part it is asked for.
        let large = BoxShape {
            w: 600.0,
            h: 400.0,
            ..rounded(9.0)
        };
        for shape in [rounded(9.0), large] {
            let whole = SoftShape::new(&shape, 14.0, (0, 0, 700, 500));
            let part = SoftShape::new(&shape, 14.0, (31, 11, 40, 30));
            for y in 11..30 {
                for x in 31..40 {
                    assert_eq!(whole.at(x, y).to_bits(), part.at(x, y).to_bits());
                }
            }
        }
    }

    #[test]
    fn equal_shapes_share_one_grid_and_different_ones_do_not() {
        let area = (0, 0, 200, 200);
        let shape = rounded(9.0);
        let first = SoftShape::new(&shape, 14.0, area);
        let same = SoftShape::new(&shape.moved(31.0, -7.0), 14.0, area);
        assert!(Rc::ptr_eq(&first.grid, &same.grid));
        assert_eq!(first.at(22, 24).to_bits(), same.at(53, 17).to_bits());
        let others = [
            (shape.moved(0.3, 0.0), 14.0),
            (shape, 15.0),
            (rounded(10.0), 14.0),
            (BoxShape { w: 61.0, ..shape }, 14.0),
            (
                BoxShape {
                    smooth: 0.5,
                    ..shape
                },
                14.0,
            ),
            (
                BoxShape {
                    ellipse: true,
                    ..shape
                },
                14.0,
            ),
        ];
        for (other, blur) in others {
            let soft = SoftShape::new(&other, blur, area);
            assert!(!Rc::ptr_eq(&first.grid, &soft.grid), "{other:?}, {blur}");
            // A kept grid has the values of one made for this shape alone.
            let own = Coverage::new(&other, blur, area, false);
            for (x, y) in [(18, 22), (50, 15), (83, 62), (24, 24)] {
                assert!((soft.at(x, y) - own.at(x, y)).abs() < 1e-5);
            }
        }
    }

    #[test]
    fn kept_grids_stay_within_their_limit() {
        for i in 0..400_u16 {
            let shape = BoxShape {
                w: 60.0 + f32::from(i),
                ..rounded(9.0)
            };
            let _ = SoftShape::new(&shape, 14.0, (0, 0, 10, 10));
            KEPT.with_borrow(|kept| assert!(kept.pixels <= KEEP_TOTAL));
        }
        KEPT.with_borrow(|kept| assert!(kept.grids.len() < 400));
    }

    #[test]
    fn sharp_corners_stay_sharp_and_round_ones_follow_the_edge() {
        assert_eq!(rounded(0.0).grown(8.0).radii, [0.0; 4]);
        assert_eq!(rounded(20.0).grown(8.0).radii, [28.0; 4]);
        assert_eq!(rounded(20.0).grown(-8.0).radii, [12.0; 4]);
        assert_eq!(rounded(5.0).grown(-8.0).radii, [0.0; 4]);
    }

    #[test]
    fn a_rotated_clip_lets_through_the_turned_box_only() {
        let rect = Geometry {
            x: 40.0,
            y: 40.0,
            width: 40.0,
            height: 10.0,
            rotation: 90.0,
        };
        let clip = ClipShape::of(rect, None).expect("rotated clip");
        assert!(clip.contains(60.0, 30.0));
        assert!(!clip.contains(45.0, 45.0));
        let upright = Geometry {
            rotation: 0.0,
            ..rect
        };
        assert!(
            ClipShape::of(upright, None).is_none(),
            "the rectangle is enough"
        );
    }
}
