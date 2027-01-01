//! The outlines the painter fills, as curves: what a vector file takes instead of pixels.

use crate::Transform;
use crate::box_shape::{BoxShape, ClipShape};
use crate::coverage::Piece;
use crate::surface_path::{
    Cap, Join as LineJoin, Placement, Points, Run, RunStep, Subpath, circle_ring, dash_run, headed,
    parse_cap, parse_join, path_geometry, path_runs, side_ink, stroke_pieces, stroke_shapes,
};
use lh_core::icons::{fills_nonzero, fit_drawing};
use lh_core::path_box::stretched_surface;
use lh_core::surface::{NodeSurface, ShadowEffect, StrokeAlign, StrokeLayer};
use lh_core::{Geometry, NodeKind, Paint};

/// One step of an outline, in page px.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Seg {
    Move(f32, f32),
    Line(f32, f32),
    /// Control point, end.
    Quad([f32; 4]),
    /// Two control points, end.
    Cubic([f32; 6]),
    Close,
}

/// How far the control points of a cubic quarter circle stand from its ends, in radii.
const ARC: f32 = 0.552_284_8;
/// Straight pieces of one smooth corner, which is no circle and no cubic.
const SMOOTH_STEPS: u16 = 32;

impl Seg {
    /// The step taken through `matrix`.
    #[must_use]
    pub fn placed(self, matrix: Option<&Transform>) -> Self {
        let Some(m) = matrix else {
            return self;
        };
        match self {
            Self::Move(x, y) => {
                let (x, y) = m.point(x, y);
                Self::Move(x, y)
            }
            Self::Line(x, y) => {
                let (x, y) = m.point(x, y);
                Self::Line(x, y)
            }
            Self::Quad([cx, cy, x, y]) => {
                let (control, end) = (m.point(cx, cy), m.point(x, y));
                Self::Quad([control.0, control.1, end.0, end.1])
            }
            Self::Cubic([ax, ay, bx, by, x, y]) => {
                let (a, b, end) = (m.point(ax, ay), m.point(bx, by), m.point(x, y));
                Self::Cubic([a.0, a.1, b.0, b.1, end.0, end.1])
            }
            Self::Close => Self::Close,
        }
    }
}

/// How a stroke ends a corner of the box that is sharp.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Join {
    Miter,
    Round(f32),
    Bevel(f32),
}

/// The outline of a box as the painter fills it, clockwise from the top edge.
fn outline(shape: &BoxShape) -> Vec<Seg> {
    joined(shape, [Join::Miter; 4])
}

/// [`outline`] with the corners of `joins` (top left, top right, bottom right, bottom left) rounded
/// or cut off.
fn joined(shape: &BoxShape, joins: [Join; 4]) -> Vec<Seg> {
    let BoxShape { x, y, w, h, .. } = *shape;
    if w <= 0.0 || h <= 0.0 {
        return Vec::new();
    }
    let (right, bottom) = (x + w, y + h);
    if shape.ellipse {
        let (rx, ry) = (w / 2.0, h / 2.0);
        let (cx, cy) = (x + rx, y + ry);
        let (ax, ay) = (rx * ARC, ry * ARC);
        return vec![
            Seg::Move(cx, y),
            Seg::Cubic([cx + ax, y, right, cy - ay, right, cy]),
            Seg::Cubic([right, cy + ay, cx + ax, bottom, cx, bottom]),
            Seg::Cubic([cx - ax, bottom, x, cy + ay, x, cy]),
            Seg::Cubic([x, cy - ay, cx - ax, y, cx, y]),
            Seg::Close,
        ];
    }
    let (extents, exponent) = shape.corner_curve();
    let [tl, tr, br, bl] = std::array::from_fn(|i| match joins[i] {
        Join::Miter => (extents[i], exponent, false),
        Join::Round(r) => (r, 2.0, false),
        Join::Bevel(cut) => (cut, 2.0, true),
    });
    let mut out = vec![Seg::Move(x + tl.0, y)];
    // Clockwise: the straight edge up to a corner, then the corner. `u` and `v` point from the
    // point of the box back along the edge before the corner and on along the edge after it.
    let corners = [
        (tr, (right, y), (-1.0, 0.0), (0.0, 1.0)),
        (br, (right, bottom), (0.0, -1.0), (-1.0, 0.0)),
        (bl, (x, bottom), (1.0, 0.0), (0.0, -1.0)),
        (tl, (x, y), (0.0, 1.0), (1.0, 0.0)),
    ];
    for ((extent, exponent, cut), at, u, v) in corners {
        out.push(Seg::Line(at.0 + u.0 * extent, at.1 + u.1 * extent));
        if cut {
            out.push(Seg::Line(at.0 + v.0 * extent, at.1 + v.1 * extent));
        } else if extent > 0.0 {
            corner(&mut out, exponent, extent, at, u, v);
        }
    }
    // A sharp or cut top left corner ends where the outline began; closing gets there.
    if tl.0 <= 0.0 || tl.2 {
        out.pop();
    }
    out.push(Seg::Close);
    out
}

/// One rounded corner of `extent` px: a quarter circle, or for a smooth corner the curve the
/// painter fills, in straight pieces.
fn corner(
    out: &mut Vec<Seg>,
    exponent: f32,
    extent: f32,
    at: (f32, f32),
    u: (f32, f32),
    v: (f32, f32),
) {
    let point = |along_u: f32, along_v: f32| {
        (
            at.0 + u.0 * along_u + v.0 * along_v,
            at.1 + u.1 * along_u + v.1 * along_v,
        )
    };
    if exponent <= 2.0 {
        let c1 = point(extent * (1.0 - ARC), 0.0);
        let c2 = point(0.0, extent * (1.0 - ARC));
        let end = point(0.0, extent);
        out.push(Seg::Cubic([c1.0, c1.1, c2.0, c2.1, end.0, end.1]));
        return;
    }
    for step in 1..=SMOOTH_STEPS {
        let turn = f32::from(step) / f32::from(SMOOTH_STEPS) * std::f32::consts::FRAC_PI_2;
        let (sin, cos) = turn.sin_cos();
        let power = 2.0 / exponent;
        let p = point(
            extent * (1.0 - sin.max(0.0).powf(power)),
            extent * (1.0 - cos.max(0.0).powf(power)),
        );
        out.push(Seg::Line(p.0, p.1));
    }
}

/// The outline of a box of `kind` with the corners of `surface`, its edges moved out by `grow`,
/// turned and moved by `matrix`.
#[must_use]
pub fn box_outline(
    kind: NodeKind,
    surface: &NodeSurface,
    rect: (f32, f32, f32, f32),
    matrix: Option<&Transform>,
    grow: f32,
) -> Vec<Seg> {
    let shape = BoxShape::of(kind, surface, rect);
    let shape = if grow == 0.0 {
        shape
    } else {
        shape.grown(grow)
    };
    outline(&shape)
        .into_iter()
        .map(|seg| seg.placed(matrix))
        .collect()
}

/// The outline of one clip of a frame with round corners or a turned one.
#[must_use]
pub fn clip_outline(clip: &ClipShape) -> Vec<Seg> {
    let (shape, matrix) = clip.parts();
    outline(shape)
        .into_iter()
        .map(|seg| seg.placed(matrix.as_ref()))
        .collect()
}

/// The filled shape of a stroke or a part of it.
#[derive(Debug, Clone, PartialEq)]
pub struct Ink {
    pub path: Vec<Seg>,
    /// A point is inside when an odd number of loops go around it; otherwise any number.
    pub evenodd: bool,
    pub cut: Option<Cut>,
}

/// What an [`Ink`] is cut to.
#[derive(Debug, Clone, PartialEq)]
pub enum Cut {
    Inside { path: Vec<Seg>, evenodd: bool },
    Outside(Vec<Seg>),
}

fn ring(points: &Points) -> Vec<Seg> {
    let mut out: Vec<Seg> = points
        .iter()
        .enumerate()
        .map(|(i, (x, y))| match i {
            0 => Seg::Move(*x, *y),
            _ => Seg::Line(*x, *y),
        })
        .collect();
    if !out.is_empty() {
        out.push(Seg::Close);
    }
    out
}

/// The pieces of a stroke as one path: every loop turns the same way, so that filling it takes
/// their union.
pub(crate) fn pieces_path(pieces: &[Piece]) -> Vec<Seg> {
    let mut out = Vec::new();
    for piece in pieces {
        match piece {
            Piece::Poly(points) => {
                let twice_area: f32 = points
                    .iter()
                    .zip(points.iter().cycle().skip(1))
                    .map(|(a, b)| a.0 * b.1 - b.0 * a.1)
                    .sum();
                let mut turned = points.clone();
                if twice_area < 0.0 {
                    turned.reverse();
                }
                out.extend(ring(&turned));
            }
            Piece::Disc((cx, cy), r) => out.extend(outline(&BoxShape {
                x: cx - r,
                y: cy - r,
                w: r * 2.0,
                h: r * 2.0,
                radii: [0.0; 4],
                smooth: 0.0,
                ellipse: true,
            })),
        }
    }
    out
}

/// The pieces of a stroke of runs in page px, each one-sided loop with what it is cut to.
fn dash_inks(runs: &[Subpath], together: bool, stroke: &StrokeLayer, scale: f32) -> Vec<Ink> {
    let pieces = stroke_pieces(runs, together, stroke, scale);
    let mut out = Vec::new();
    if !pieces.centred.is_empty() {
        out.push(Ink {
            path: pieces_path(&pieces.centred),
            evenodd: false,
            cut: None,
        });
    }
    for (loops, pieces) in pieces.cut {
        let edge: Vec<Seg> = loops.iter().flat_map(ring).collect();
        out.push(Ink {
            path: pieces_path(&pieces),
            evenodd: false,
            cut: Some(match stroke.align {
                StrokeAlign::Inner => Cut::Inside {
                    path: edge,
                    evenodd: false,
                },
                _ => Cut::Outside(edge),
            }),
        });
    }
    out
}

/// The shapes of one stroke layer of a box, as the painter covers it: chosen sides, dashes fitted to
/// corners, dashes, or the ring between two outlines.
#[must_use]
pub fn box_stroke(
    kind: NodeKind,
    surface: &NodeSurface,
    rect: (f32, f32, f32, f32),
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
) -> Vec<Ink> {
    let shape = BoxShape::of(kind, surface, rect);
    let scale = matrix.map_or(1.0, Transform::length_scale);
    if let Some(side) = side_ink(&shape, matrix, stroke) {
        let mut band = ring(&side.outer);
        // The inner loop turns the other way: the two share the edges of the sides that are not
        // chosen, and a renderer that adds up coverage then finds nothing there.
        band.extend(side.inner.iter().flat_map(|inner| {
            let back: Points = inner.iter().rev().copied().collect();
            ring(&back)
        }));
        return vec![match side.dashes {
            None => Ink {
                path: band,
                evenodd: true,
                cut: None,
            },
            Some(dashes) => Ink {
                path: pieces_path(&dashes),
                evenodd: false,
                cut: Some(Cut::Inside {
                    path: band,
                    evenodd: true,
                }),
            },
        }];
    }
    if let Some(run) = dash_run(&shape, matrix, stroke) {
        return dash_inks(&[run], false, stroke, scale);
    }
    let (inward, outward) = match stroke.align {
        StrokeAlign::Inner => (stroke.thickness, 0.0),
        StrokeAlign::Outer => (0.0, stroke.thickness),
        StrokeAlign::Center => (stroke.thickness / 2.0, stroke.thickness / 2.0),
    };
    let mut path = beyond(&shape, stroke, outward);
    path.extend(outline(&shape.grown(-inward)));
    vec![Ink {
        path: path.into_iter().map(|seg| seg.placed(matrix)).collect(),
        evenodd: true,
        cut: None,
    }]
}

/// The outer edge of a stroke that reaches `outward` beyond the box.
fn beyond(shape: &BoxShape, stroke: &StrokeLayer, outward: f32) -> Vec<Seg> {
    // A round or cut join ends a sharp corner of the box outside it.
    let joins = std::array::from_fn(|i| {
        if outward <= 0.0 || shape.radii[i] > 0.0 {
            return Join::Miter;
        }
        match stroke.join.as_str() {
            "round" => Join::Round(outward),
            "bevel" => Join::Bevel(outward),
            _ => Join::Miter,
        }
    });
    joined(&shape.grown(outward), joins)
}

/// What a whole outer stroke and its box cover together. `None` for another alignment, a dashed
/// line or one of some sides.
#[must_use]
pub fn box_stroke_cover(
    kind: NodeKind,
    surface: &NodeSurface,
    rect: (f32, f32, f32, f32),
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
) -> Option<Vec<Seg>> {
    let shape = BoxShape::of(kind, surface, rect);
    if stroke.align != StrokeAlign::Outer
        || side_ink(&shape, matrix, stroke).is_some()
        || dash_run(&shape, matrix, stroke).is_some()
    {
        return None;
    }
    let path = beyond(&shape, stroke, stroke.thickness);
    Some(path.into_iter().map(|seg| seg.placed(matrix)).collect())
}

/// The box that the paint of a stroke is laid over: the layer and what of the stroke lies outside.
#[must_use]
pub fn stroke_area(
    (x, y, w, h): (f32, f32, f32, f32),
    stroke: &StrokeLayer,
) -> (f32, f32, f32, f32) {
    let out = crate::surface_paint::outside(stroke);
    (x - out, y - out, w + 2.0 * out, h + 2.0 * out)
}

/// The shape that casts a shadow of a box: grown for a drop shadow, shrunk for an inner one, and
/// moved by the offset in the frame of the layer.
#[must_use]
pub fn shadow_outline(
    kind: NodeKind,
    surface: &NodeSurface,
    rect: (f32, f32, f32, f32),
    matrix: Option<&Transform>,
    shadow: &ShadowEffect,
) -> Vec<Seg> {
    let grow = if shadow.kind == "inner" {
        -shadow.spread
    } else {
        shadow.spread
    };
    let shape = BoxShape::of(kind, surface, rect)
        .grown(grow)
        .moved(shadow.offset_x, shadow.offset_y);
    outline(&shape)
        .into_iter()
        .map(|seg| seg.placed(matrix))
        .collect()
}

/// One run of a path, in page px.
#[derive(Debug, Clone, PartialEq)]
pub struct PathRun {
    pub path: Vec<Seg>,
    /// Inner and outer alignment of a stroke apply.
    pub aligned: bool,
}

/// What the path painter covers of a layer with curves or a network.
#[derive(Debug, Clone, PartialEq)]
pub struct PathOutline {
    pub runs: Vec<PathRun>,
    /// The areas that are filled, all turning the same way, so that filling them takes their union.
    pub regions: Vec<Seg>,
    /// A px of the layer is this long on the page.
    pub scale: f32,
}

impl PathOutline {
    /// A box around every end and control point of the runs, `reach` further out, as path data.
    #[must_use]
    pub fn bounds(&self, reach: f32) -> String {
        let points = self.runs.iter().flat_map(|run| path_points(&run.path));
        let (mut left, mut top) = (f32::MAX, f32::MAX);
        let (mut right, mut bottom) = (f32::MIN, f32::MIN);
        for (x, y) in points {
            (left, top) = (left.min(x), top.min(y));
            (right, bottom) = (right.max(x), bottom.max(y));
        }
        if left > right {
            return String::new();
        }
        let (left, top) = ((left - reach).floor(), (top - reach).floor());
        let (right, bottom) = ((right + reach).ceil(), (bottom + reach).ceil());
        format!("M{left} {top}H{right}V{bottom}H{left}Z")
    }
}

fn run_path(run: &Run, placement: &Placement, turned_back: bool) -> Vec<Seg> {
    let map = |x: f32, y: f32| placement.map((x, y));
    // Each step with where it starts, so that it can be walked from either end.
    let mut from = run.start;
    let mut steps: Vec<((f32, f32), RunStep)> = Vec::new();
    for step in &run.steps {
        steps.push((from, *step));
        from = match *step {
            RunStep::Line(x, y) | RunStep::Cubic([_, _, _, _, x, y]) => (x, y),
        };
    }
    if turned_back {
        steps.reverse();
    }
    let start = map(
        if turned_back { from.0 } else { run.start.0 },
        if turned_back { from.1 } else { run.start.1 },
    );
    let mut out = vec![Seg::Move(start.0, start.1)];
    out.extend(steps.into_iter().map(|(from, step)| match step {
        RunStep::Line(x, y) => {
            let (x, y) = if turned_back { from } else { (x, y) };
            let end = map(x, y);
            Seg::Line(end.0, end.1)
        }
        RunStep::Cubic([ax, ay, bx, by, x, y]) => {
            let ((ax, ay), (bx, by), (x, y)) = if turned_back {
                ((bx, by), (ax, ay), from)
            } else {
                ((ax, ay), (bx, by), (x, y))
            };
            let (a, b, end) = (map(ax, ay), map(bx, by), map(x, y));
            Seg::Cubic([a.0, a.1, b.0, b.1, end.0, end.1])
        }
    }));
    if run.closed {
        out.push(Seg::Close);
    }
    out
}

/// The curves of a path layer in the box `rect`, placed by `transform`.
#[must_use]
pub fn path_outline(surface: &NodeSurface, rect: &Geometry, transform: &Transform) -> PathOutline {
    let placement = Placement {
        rect: *rect,
        transform: *transform,
    };
    let (mut runs, mut regions) = (Vec::new(), Vec::new());
    // Points written for another size are drawn times box/path_box (`paint.path-box.1`).
    let stretched = stretched_surface(surface, rect.width, rect.height);
    let surface = stretched.as_ref().unwrap_or(surface);
    // A drawing on a grid is drawn to fit its box.
    let fitted = fit_drawing(surface, &Paint::None, rect.width, rect.height);
    let surface = fitted.as_ref().map_or(surface, |(surface, _)| surface);
    for run in path_runs(surface) {
        runs.push(PathRun {
            path: run_path(&run, &placement, false),
            aligned: run.aligned,
        });
        if run.region {
            // A region that turns the other way is walked back.
            let points = path_points(&run_path(&run, &placement, false));
            let twice_area: f32 = points
                .iter()
                .zip(points.iter().cycle().skip(1))
                .map(|(a, b)| a.0 * b.1 - b.0 * a.1)
                .sum();
            // Where the loops are filled together, an inner one that runs the other way is a hole.
            let turned_back = !fills_nonzero(surface) && twice_area < 0.0;
            let mut path = run_path(&run, &placement, turned_back);
            if path.last() != Some(&Seg::Close) {
                path.push(Seg::Close);
            }
            regions.extend(path);
        }
    }
    PathOutline {
        runs,
        regions,
        scale: placement.length_scale(),
    }
}

/// The ends and control points of a path, which turn as the path does.
fn path_points(path: &[Seg]) -> Vec<(f32, f32)> {
    let mut points = Vec::new();
    for seg in path {
        match *seg {
            Seg::Move(x, y) | Seg::Line(x, y) => points.push((x, y)),
            Seg::Quad([cx, cy, x, y]) => points.extend([(cx, cy), (x, y)]),
            Seg::Cubic([ax, ay, bx, by, x, y]) => points.extend([(ax, ay), (bx, by), (x, y)]),
            Seg::Close => {}
        }
    }
    points
}

/// The pieces of a dashed stroke of a path layer, or `None` when every run of it is a solid line.
#[must_use]
pub fn path_dashes(
    surface: &NodeSurface,
    rect: &Geometry,
    transform: &Transform,
    stroke: &StrokeLayer,
) -> Option<Vec<Ink>> {
    let placement = Placement {
        rect: *rect,
        transform: *transform,
    };
    let scale = placement.length_scale();
    if stroke.dash.iter().all(|d| *d <= 0.0) {
        return None;
    }
    let stretched = stretched_surface(surface, rect.width, rect.height);
    let surface = stretched.as_ref().unwrap_or(surface);
    let mut runs = path_geometry(surface).subpaths;
    for point in runs.iter_mut().flat_map(|run| &mut run.points) {
        *point = placement.map(*point);
    }
    Some(dash_inks(&runs, fills_nonzero(surface), stroke, scale))
}

/// The pieces of a stroke with heads (`shapes.1`): the line that stops inside each head, and the
/// heads with it in one shape, as the painter covers them. `spread` px of the layer widen it, or
/// narrow it when negative; the heads keep the size of the stroke and only their edge moves.
/// `None` for a stroke that has no head to draw.
#[must_use]
pub fn path_headed(
    surface: &NodeSurface,
    rect: &Geometry,
    transform: &Transform,
    stroke: &StrokeLayer,
    spread: f32,
) -> Option<Vec<Ink>> {
    let stretched = stretched_surface(surface, rect.width, rect.height);
    let surface = stretched.as_ref().unwrap_or(surface);
    let heads = headed(surface, stroke)?;
    if heads.polys.is_empty() && heads.discs.is_empty() {
        return None;
    }
    let placement = Placement {
        rect: *rect,
        transform: *transform,
    };
    let scale = placement.length_scale();
    let place =
        |points: &[(f32, f32)]| -> Points { points.iter().map(|p| placement.map(*p)).collect() };
    let mut marks: Vec<Piece> = heads
        .polys
        .iter()
        .map(|poly| Piece::Poly(place(poly)))
        .collect();
    marks.extend(
        heads
            .discs
            .iter()
            .map(|(center, radius)| Piece::Disc(placement.map(*center), radius * scale)),
    );
    let edge: Vec<Piece> = heads
        .polys
        .iter()
        .cloned()
        .chain(heads.discs.iter().map(|(c, r)| circle_ring(*c, *r)))
        .filter(|_| spread != 0.0)
        .flat_map(|ring| {
            let width = spread.abs() * scale;
            stroke_shapes(&place(&ring), true, width, Cap::Butt, LineJoin::Round)
        })
        .collect();
    let wider = StrokeLayer {
        thickness: stroke.thickness + 2.0 * spread,
        ..stroke.clone()
    };
    let mut runs = heads.runs;
    for run in &mut runs {
        run.points = place(&run.points);
    }
    let mut inks = if wider.thickness > 0.0 {
        dash_inks(&runs, fills_nonzero(surface), &wider, scale)
    } else {
        Vec::new()
    };
    if spread < 0.0 {
        inks.push(Ink {
            path: pieces_path(&marks),
            evenodd: false,
            cut: Some(Cut::Outside(pieces_path(&edge))),
        });
        return Some(inks);
    }
    marks.extend(edge);
    let marks = pieces_path(&marks);
    match inks.iter_mut().find(|ink| ink.cut.is_none()) {
        Some(line) => line.path.extend(marks),
        None => inks.push(Ink {
            path: marks,
            evenodd: false,
            cut: None,
        }),
    }
    Some(inks)
}

/// The caps and joins of a stroke as the painter reads their names.
#[must_use]
pub fn stroke_ends(stroke: &StrokeLayer) -> (&'static str, &'static str) {
    (
        parse_cap(&stroke.cap).name(),
        parse_join(&stroke.join).name(),
    )
}
