//! CPU paint for vector geometry stored on `node.surface` (ED30, ED31).
//!
//! Curves and network edges are in node-local space: the origin is the node's
//! top-left corner. Geometry is derived at paint time and never written back.
//! A node that carries path geometry paints the path instead of its box.
//!
//! The node transform (rotation about the box center, then the display-item
//! matrix) is applied to the path points before flattened shapes are
//! rasterized. Strokes honor alignment (closed paths only), caps, joins and
//! dashes from `surface.strokes`.

use crate::Transform;
use crate::box_shape::{BoxShape, Clip, blur_reach};
use crate::coverage::{Mask, Piece, PixelArea, bounds};
use crate::glyph_paint::soften;
use crate::surface_paint::{
    NO_INK, Split, StrokeColor, apply_fills, blend_over, faded, outside, paint_rgba, source_over,
};
use lh_core::Geometry;
use lh_core::Paint;
use lh_core::icons::{drawing_box_of, fills_nonzero, fit_drawing};
use lh_core::path_box::stretched_surface;
use lh_core::shapes::{HeadMark, has_heads, head_geometry};
use lh_core::surface::{
    CubicCurve, FillPaint, NodeSurface, Rgba, StrokeAlign, StrokeLayer, StrokeSide, Vec2,
    VectorNetwork, VectorRegion, cubic_at,
};
use std::collections::{HashMap, HashSet};

/// Line segments per cubic when flattening; an enlarged curve gets more of them.
const CURVE_SEGMENTS: usize = 32;
const MAX_CURVE_SEGMENTS: usize = 256;
/// How far a flattened curve may lie from the real one, in px.
const FLATNESS: f32 = 0.1;
/// Endpoint distance below which two curve ends count as joined.
const JOIN_EPSILON: f32 = 1.0e-3;
/// Miter joins longer than this multiple of the half width fall back to bevel.
pub(crate) const MITER_LIMIT: f32 = 4.0;
/// Dash pieces per subpath above which the dash pattern is ignored (solid).
const MAX_DASH_PIECES: usize = 20_000;

/// True when the surface carries curves or a network with at least one edge.
#[must_use]
pub fn has_path_geometry(surface: &NodeSurface) -> bool {
    surface.curves.as_ref().is_some_and(|c| !c.is_empty())
        || surface
            .network
            .as_ref()
            .is_some_and(|n| !n.edges.is_empty())
}

/// One stroked run of points. `closed` runs repeat no point; the last point
/// joins back to the first.
#[derive(Debug, Clone, PartialEq)]
pub struct Subpath {
    pub points: Vec<(f32, f32)>,
    pub closed: bool,
    /// Inner/outer alignment applies. False for open runs and for every run of
    /// a surface flagged `path_open` (they stroke centered).
    pub aligned: bool,
}

/// Flattened path geometry in node-local space.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct PathGeometry {
    /// Runs to stroke (curves, network edges, closed loops).
    pub subpaths: Vec<Subpath>,
    /// Closed, fillable loops (closed curves and network regions that are not open).
    pub regions: Vec<Vec<(f32, f32)>>,
    /// The edges of the regions that no other region lies along, and whether each is a whole loop.
    pub rim: Vec<(Vec<(f32, f32)>, bool)>,
}

fn same_point(a: (f32, f32), b: (f32, f32)) -> bool {
    (a.0 - b.0).abs() <= JOIN_EPSILON && (a.1 - b.1).abs() <= JOIN_EPSILON
}

/// Segments that keep a cubic within [`FLATNESS`], from its largest second difference.
fn curve_segments(curve: &CubicCurve) -> usize {
    let bend = |a: Vec2, b: Vec2, c: Vec2| (a.x - 2.0 * b.x + c.x).hypot(a.y - 2.0 * b.y + c.y);
    let bent = bend(curve.p0, curve.c1, curve.c2).max(bend(curve.c1, curve.c2, curve.p1));
    // A cast from a number that is not finite gives the smallest or the largest count.
    ((0.75 * bent / FLATNESS).sqrt().ceil() as usize).clamp(CURVE_SEGMENTS, MAX_CURVE_SEGMENTS)
}

/// One step of a run as it is written down, before it is flattened.
#[derive(Debug, Clone, Copy)]
pub(crate) enum RunStep {
    Line(f32, f32),
    Cubic([f32; 6]),
}

/// One run of a path in node-local space: where it starts and its steps.
#[derive(Debug, Clone)]
pub(crate) struct Run {
    pub start: (f32, f32),
    pub steps: Vec<RunStep>,
    /// The last point joins back to the first.
    pub closed: bool,
    /// Inner/outer alignment applies.
    pub aligned: bool,
    /// The run goes around a fillable area.
    pub region: bool,
    /// The last step of a closed run repeats the start.
    repeats: bool,
}

impl Run {
    fn points(&self) -> Vec<(f32, f32)> {
        let mut points = vec![self.start];
        let mut from = self.start;
        for step in &self.steps {
            match *step {
                RunStep::Line(x, y) => {
                    points.push((x, y));
                    from = (x, y);
                }
                RunStep::Cubic([ax, ay, bx, by, x, y]) => {
                    let curve = CubicCurve {
                        id: String::new(),
                        p0: Vec2 {
                            x: from.0,
                            y: from.1,
                        },
                        c1: Vec2 { x: ax, y: ay },
                        c2: Vec2 { x: bx, y: by },
                        p1: Vec2 { x, y },
                    };
                    let segments = curve_segments(&curve);
                    for i in 1..=segments {
                        let p = cubic_at(&curve, i as f32 / segments as f32);
                        points.push((p.x, p.y));
                    }
                    from = (x, y);
                }
            }
        }
        if self.repeats {
            points.pop();
        }
        points
    }
}

/// The edges of the regions that no other region lies along, and whether each is a whole loop.
type Rim = Vec<(Vec<(f32, f32)>, bool)>;

/// Whether a curve is a line with its handles at the thirds, as a computed outline writes it.
fn is_straight(curve: &CubicCurve) -> bool {
    let at = |handle: Vec2, part: f32| {
        let x = curve.p0.x + (curve.p1.x - curve.p0.x) * part;
        let y = curve.p0.y + (curve.p1.y - curve.p0.y) * part;
        (handle.x - x).abs() <= 0.002 && (handle.y - y).abs() <= 0.002
    };
    at(curve.c1, 1.0 / 3.0) && at(curve.c2, 2.0 / 3.0)
}

/// The runs of the curves and network of a surface: curves, then edges outside every region, then
/// the loops of the regions. Beside them the rim of the network.
///
/// Consecutive curves whose end meets the next start form one run. A run whose
/// end meets its start is closed (stroke alignment applies, fill is drawn)
/// unless the surface says `path_open`.
fn path_runs_and_rim(surface: &NodeSurface) -> (Vec<Run>, Rim) {
    let mut runs: Vec<Run> = Vec::new();
    let mut rim: Rim = Vec::new();
    let path_open = surface.path_open == Some(true);
    if let Some(curves) = &surface.curves {
        let mut open: Option<(Run, (f32, f32))> = None;
        let flush = |open: &mut Option<(Run, (f32, f32))>, runs: &mut Vec<Run>| {
            let Some((mut run, end)) = open.take() else {
                return;
            };
            let closed = !path_open && same_point(run.start, end);
            run.closed = closed;
            run.aligned = closed;
            run.region = closed;
            run.repeats = closed;
            runs.push(run);
        };
        for curve in curves {
            let start = (curve.p0.x, curve.p0.y);
            if open
                .as_ref()
                .is_some_and(|(_, end)| !same_point(*end, start))
            {
                flush(&mut open, &mut runs);
            }
            let (run, end) = open.get_or_insert_with(|| {
                let run = Run {
                    start,
                    steps: Vec::new(),
                    closed: false,
                    aligned: false,
                    region: false,
                    repeats: false,
                };
                (run, start)
            });
            // The sides of a computed outline are lines, however long (`shapes.1`).
            run.steps
                .push(if surface.computed_outline && is_straight(curve) {
                    RunStep::Line(curve.p1.x, curve.p1.y)
                } else {
                    RunStep::Cubic([
                        curve.c1.x, curve.c1.y, curve.c2.x, curve.c2.y, curve.p1.x, curve.p1.y,
                    ])
                });
            *end = (curve.p1.x, curve.p1.y);
        }
        flush(&mut open, &mut runs);
    }
    if let Some(network) = &surface.network {
        let vertices: HashMap<&str, (f32, f32)> = network
            .vertices
            .iter()
            .map(|v| (v.id.as_str(), (v.x, v.y)))
            .collect();
        let line = |start: (f32, f32), rest: &[(f32, f32)], closed: bool| Run {
            start,
            steps: rest.iter().map(|p| RunStep::Line(p.0, p.1)).collect(),
            closed,
            aligned: closed && !path_open,
            region: closed,
            repeats: false,
        };
        let mut in_loop: HashSet<&str> = HashSet::new();
        let mut shared: HashSet<&str> = HashSet::new();
        let mut loops: Vec<Run> = Vec::new();
        for region in &network.regions {
            if let Some((points, edge_ids)) = region_loop(network, region, &vertices) {
                for id in edge_ids {
                    if !in_loop.insert(id) {
                        shared.insert(id);
                    }
                }
                loops.push(line(points[0], &points[1..], true));
            }
        }
        for edge in &network.edges {
            if in_loop.contains(edge.id.as_str()) {
                continue;
            }
            if let (Some(a), Some(b)) =
                (vertices.get(edge.a.as_str()), vertices.get(edge.b.as_str()))
            {
                runs.push(line(*a, &[*b], false));
            }
        }
        if shared.is_empty() {
            let whole = loops.iter().map(|run| (run.points(), true));
            rim.extend(whole);
        } else {
            for edge in &network.edges {
                let id = edge.id.as_str();
                if let (true, false, Some(a), Some(b)) = (
                    in_loop.contains(id),
                    shared.contains(id),
                    vertices.get(edge.a.as_str()),
                    vertices.get(edge.b.as_str()),
                ) {
                    rim.push((vec![*a, *b], false));
                }
            }
        }
        runs.extend(loops);
    }
    (runs, rim)
}

/// The runs of [`path_runs_and_rim`].
pub(crate) fn path_runs(surface: &NodeSurface) -> Vec<Run> {
    path_runs_and_rim(surface).0
}

/// Flatten the curves and network of a surface.
#[must_use]
pub fn path_geometry(surface: &NodeSurface) -> PathGeometry {
    let mut geometry = PathGeometry::default();
    let (runs, network_rim) = path_runs_and_rim(surface);
    for run in runs {
        let points = run.points();
        if run.region {
            geometry.regions.push(points.clone());
        }
        // A closed run of curves is a region of its own, and its own rim.
        if run.repeats {
            geometry.rim.push((points.clone(), true));
        }
        geometry.subpaths.push(Subpath {
            points,
            closed: run.closed,
            aligned: run.aligned,
        });
    }
    geometry.rim.extend(network_rim);
    geometry
}

type RegionLoop<'a> = (Vec<(f32, f32)>, Vec<&'a str>);

/// Chain the region's edges into one closed loop. `None` when the region is
/// open, an edge is missing, the edges do not chain, or the loop is not closed.
fn region_loop<'a>(
    network: &'a VectorNetwork,
    region: &'a VectorRegion,
    vertices: &HashMap<&str, (f32, f32)>,
) -> Option<RegionLoop<'a>> {
    if region.open || region.edge_ids.is_empty() {
        return None;
    }
    let mut remaining: Vec<(&str, &str)> = Vec::new();
    let mut edge_ids: Vec<&str> = Vec::new();
    for id in &region.edge_ids {
        let edge = network.edges.iter().find(|e| &e.id == id)?;
        remaining.push((edge.a.as_str(), edge.b.as_str()));
        edge_ids.push(edge.id.as_str());
    }
    let (start, mut current) = remaining.remove(0);
    let mut ids = vec![start];
    while !remaining.is_empty() {
        let index = remaining
            .iter()
            .position(|(a, b)| *a == current || *b == current)?;
        let (a, b) = remaining.remove(index);
        ids.push(current);
        current = if a == current { b } else { a };
    }
    if current != start {
        return None;
    }
    let points: Vec<(f32, f32)> = ids
        .iter()
        .map(|id| vertices.get(id).copied())
        .collect::<Option<_>>()?;
    (points.len() >= 3).then_some((points, edge_ids))
}

fn winding(contour: &[(f32, f32)], x: f32, y: f32) -> i32 {
    let n = contour.len();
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

/// Where a path node sits: its untransformed box, and the matrix applied after
/// rotating about the box center (`rect.rotation` in degrees).
#[derive(Debug, Clone, Copy)]
pub struct Placement {
    pub rect: Geometry,
    pub transform: Transform,
}

impl Placement {
    fn identity(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self {
            rect: Geometry {
                x,
                y,
                width: w,
                height: h,
                rotation: 0.0,
            },
            transform: Transform::identity(),
        }
    }

    /// Node-local point to canvas space.
    pub(crate) fn map(&self, (px, py): (f32, f32)) -> (f32, f32) {
        let (mut x, mut y) = (px + self.rect.x, py + self.rect.y);
        if self.rect.rotation != 0.0 {
            let (cx, cy) = (
                self.rect.x + self.rect.width / 2.0,
                self.rect.y + self.rect.height / 2.0,
            );
            let (sin, cos) = self.rect.rotation.to_radians().sin_cos();
            let (dx, dy) = (x - cx, y - cy);
            x = cx + dx * cos - dy * sin;
            y = cy + dx * sin + dy * cos;
        }
        self.transform.point(x, y)
    }

    /// Length scale of the matrix (square root of the area scale).
    pub(crate) fn length_scale(&self) -> f32 {
        self.transform.length_scale()
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Cap {
    Butt,
    Round,
    Square,
}

impl Cap {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Butt => "butt",
            Self::Round => "round",
            Self::Square => "square",
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Join {
    Miter,
    Round,
    Bevel,
}

impl Join {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Miter => "miter",
            Self::Round => "round",
            Self::Bevel => "bevel",
        }
    }
}

fn unit(a: (f32, f32), b: (f32, f32)) -> Option<(f32, f32)> {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len = dx.hypot(dy);
    (len > 1.0e-6).then(|| (dx / len, dy / len))
}

/// Shapes whose union is the stroke of one run (half width `half`).
pub(crate) fn stroke_shapes(
    points: &[(f32, f32)],
    closed: bool,
    half: f32,
    cap: Cap,
    join: Join,
) -> Vec<Piece> {
    let mut pts: Vec<(f32, f32)> = Vec::with_capacity(points.len());
    for p in points {
        if pts.last().is_none_or(|last| unit(*last, *p).is_some()) {
            pts.push(*p);
        }
    }
    if closed && pts.len() > 1 && unit(pts[0], pts[pts.len() - 1]).is_none() {
        pts.pop();
    }
    let mut shapes = Vec::new();
    if pts.len() < 2 {
        if let (Some(p), Cap::Round) = (pts.first(), cap) {
            shapes.push(Piece::Disc(*p, half));
        }
        return shapes;
    }
    let count = if closed { pts.len() } else { pts.len() - 1 };
    let dirs: Vec<(f32, f32)> = (0..count)
        .map(|i| unit(pts[i], pts[(i + 1) % pts.len()]).unwrap_or((1.0, 0.0)))
        .collect();
    for i in 0..count {
        let (mut a, mut b) = (pts[i], pts[(i + 1) % pts.len()]);
        let d = dirs[i];
        if cap == Cap::Square && !closed {
            if i == 0 {
                a = (a.0 - d.0 * half, a.1 - d.1 * half);
            }
            if i == count - 1 {
                b = (b.0 + d.0 * half, b.1 + d.1 * half);
            }
        }
        let n = (-d.1 * half, d.0 * half);
        shapes.push(Piece::Poly(vec![
            (a.0 + n.0, a.1 + n.1),
            (b.0 + n.0, b.1 + n.1),
            (b.0 - n.0, b.1 - n.1),
            (a.0 - n.0, a.1 - n.1),
        ]));
    }
    if !closed && cap == Cap::Round {
        shapes.push(Piece::Disc(pts[0], half));
        shapes.push(Piece::Disc(pts[pts.len() - 1], half));
    }
    let joints = if closed { 0..count } else { 1..count };
    for i in joints {
        let (d0, d1) = if closed {
            (dirs[(i + count - 1) % count], dirs[i])
        } else {
            (dirs[i - 1], dirs[i])
        };
        let v = pts[i];
        let cross = d0.0 * d1.1 - d0.1 * d1.0;
        let dot = d0.0 * d1.0 + d0.1 * d1.1;
        if cross.abs() < 1.0e-6 && dot > 0.0 {
            continue;
        }
        if join == Join::Round {
            shapes.push(Piece::Disc(v, half));
            continue;
        }
        let side = if cross > 0.0 { -half } else { half };
        let p1 = (v.0 - d0.1 * side, v.1 + d0.0 * side);
        let p2 = (v.0 - d1.1 * side, v.1 + d1.0 * side);
        let miter_ratio = (2.0 / (1.0 + dot).max(1.0e-6)).sqrt();
        if join == Join::Miter && miter_ratio <= MITER_LIMIT {
            let k = side / (1.0 + dot);
            let tip = (v.0 - (d0.1 + d1.1) * k, v.1 + (d0.0 + d1.0) * k);
            shapes.push(Piece::Poly(vec![v, p1, tip, p2]));
        } else {
            shapes.push(Piece::Poly(vec![v, p1, p2]));
        }
    }
    shapes
}

/// Split a run into the "on" pieces of a dash pattern. `None` when the
/// pattern is unusable (empty, negative, non-finite, sums to zero) or would
/// produce more than [`MAX_DASH_PIECES`] pieces: the run then stays solid.
fn dash_pieces(points: &[(f32, f32)], closed: bool, dash: &[f32]) -> Option<Vec<Vec<(f32, f32)>>> {
    if dash.is_empty() || dash.iter().any(|d| !d.is_finite() || *d < 0.0) {
        return None;
    }
    let mut pattern: Vec<f32> = dash.to_vec();
    if pattern.len() % 2 == 1 {
        pattern.extend_from_slice(dash);
    }
    let cycle: f32 = pattern.iter().sum();
    if cycle <= 0.0 {
        return None;
    }
    let mut pts = points.to_vec();
    if closed && let Some(first) = pts.first().copied() {
        pts.push(first);
    }
    let length: f32 = pts
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .sum();
    if length / cycle * (pattern.len() as f32 / 2.0) > MAX_DASH_PIECES as f32 {
        return None;
    }
    let mut pieces: Vec<Vec<(f32, f32)>> = Vec::new();
    let mut index = 0;
    let mut left = pattern[0];
    let mut current: Vec<(f32, f32)> = Vec::new();
    if pts.is_empty() {
        return Some(pieces);
    }
    if index % 2 == 0 {
        current.push(pts[0]);
    }
    for w in pts.windows(2) {
        let (a, b) = (w[0], w[1]);
        let seg = (b.0 - a.0).hypot(b.1 - a.1);
        let mut at = 0.0;
        while seg - at > left {
            at += left;
            let t = at / seg;
            let p = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
            if index % 2 == 0 {
                current.push(p);
                pieces.push(std::mem::take(&mut current));
            } else {
                current.push(p);
            }
            index = (index + 1) % pattern.len();
            left = pattern[index];
            if left == 0.0 && seg - at <= 0.0 {
                break;
            }
        }
        left -= seg - at;
        if index % 2 == 0 {
            current.push(b);
        }
    }
    if index % 2 == 0 && current.len() > 1 {
        pieces.push(current);
    }
    Some(pieces)
}

pub(crate) fn parse_cap(name: &str) -> Cap {
    match name {
        "round" => Cap::Round,
        "square" => Cap::Square,
        _ => Cap::Butt,
    }
}

pub(crate) fn parse_join(name: &str) -> Join {
    match name {
        "round" => Join::Round,
        "bevel" => Join::Bevel,
        _ => Join::Miter,
    }
}

/// Smallest stroke half width of a hit shape, in canvas px, so a hairline
/// stays clickable.
const HIT_MIN_TOLERANCE: f32 = 1.0;

/// What a click can land on for a placed path node, in canvas space: the
/// closed regions that have a visible fill, and the stroke outline of every
/// visible stroke layer (convex polygons and round discs, with the layer's
/// caps and joins). Built with the same [`Placement`] and the same
/// `stroke_shapes` the painter uses, so it follows rotation, matrix, caps and
/// joins.
///
/// Dashes are not part of a hit shape: a dashed stroke is hit as a solid line,
/// so the gaps of a dash stay selectable. Inner and outer alignment hit the
/// full stroke width on both sides of the run.
#[derive(Debug, Clone, PartialEq)]
pub struct HitShape {
    pub regions: Vec<Vec<(f32, f32)>>,
    /// Convex stroke polygons: segment quads, joins and square caps.
    pub polys: Vec<Vec<(f32, f32)>>,
    /// Round caps and round joins: `(center x, center y, radius)`.
    pub discs: Vec<(f32, f32, f32)>,
}

impl HitShape {
    /// True when the point is inside a filled region or a stroke outline.
    #[must_use]
    pub fn contains(&self, x: f32, y: f32) -> bool {
        self.regions.iter().any(|region| winding(region, x, y) != 0)
            || self
                .polys
                .iter()
                .any(|poly| Piece::Poly(poly.clone()).contains(x, y))
            || self
                .discs
                .iter()
                .any(|(cx, cy, r)| (x - cx).hypot(y - cy) <= *r)
    }
}

/// True when painting `surface` over the node paint puts a visible color in a
/// closed region: a visible node paint, or a visible fill layer that is not
/// transparent, fully clear or a broken image.
#[must_use]
pub fn has_visible_fill(paint: &Paint, surface: &NodeSurface) -> bool {
    if paint_rgba(paint).is_some() {
        return true;
    }
    surface.fills.iter().flatten().any(|fill| {
        fill.visible
            && fill.opacity > 0.0
            && match &fill.paint {
                FillPaint::Solid { color, .. } => color.a > 0,
                FillPaint::Gradient { gradient } => gradient_has_ink(gradient),
                FillPaint::Image { status, .. } => status != "broken",
            }
    })
}

fn gradient_has_ink(gradient: &lh_core::surface::Gradient) -> bool {
    use lh_core::surface::Gradient;
    match gradient {
        Gradient::Linear { stops, .. }
        | Gradient::Radial { stops, .. }
        | Gradient::Angular { stops, .. } => stops.iter().any(|stop| stop.color.a > 0),
    }
}

/// The line and the heads of one stroke with heads (`shapes.1`), in node px.
pub(crate) struct Headed {
    /// The runs the line is stroked along: each open end stops inside its head.
    pub(crate) runs: Vec<Subpath>,
    /// Convex pieces of the heads that are polygons.
    pub(crate) polys: Vec<Vec<(f32, f32)>>,
    /// The circle heads: centre and radius.
    pub(crate) discs: Vec<((f32, f32), f32)>,
}

/// `None` for a stroke without heads.
pub(crate) fn headed(surface: &NodeSurface, stroke: &StrokeLayer) -> Option<Headed> {
    if !has_heads(stroke) {
        return None;
    }
    let line = head_geometry(
        surface,
        stroke.thickness,
        stroke.start_head.as_deref(),
        stroke.end_head.as_deref(),
    );
    let trimmed = NodeSurface {
        curves: line.curves,
        network: line.network,
        path_open: surface.path_open,
        ..NodeSurface::default()
    };
    let mut polys = Vec::new();
    let mut discs = Vec::new();
    for mark in line.marks {
        match mark {
            HeadMark::Circle { center, radius } => discs.push(((center.x, center.y), radius)),
            HeadMark::Polygon(points) => {
                let points: Vec<(f32, f32)> = points.iter().map(|p| (p.x, p.y)).collect();
                // Pieces are convex: a head with a notch is two triangles from its tip.
                if let [tip, left, notch, right] = points[..]
                    && !is_convex(&points)
                {
                    polys.push(vec![tip, left, notch]);
                    polys.push(vec![tip, notch, right]);
                } else {
                    polys.push(points);
                }
            }
        }
    }
    Some(Headed {
        runs: path_geometry(&trimmed).subpaths,
        polys,
        discs,
    })
}

fn is_convex(points: &[(f32, f32)]) -> bool {
    let count = points.len();
    let (mut left, mut right) = (false, false);
    for i in 0..count {
        let (a, b, c) = (points[i], points[(i + 1) % count], points[(i + 2) % count]);
        let turn = (b.0 - a.0) * (c.1 - b.1) - (b.1 - a.1) * (c.0 - b.0);
        left |= turn > 0.0;
        right |= turn < 0.0;
    }
    !(left && right)
}

/// Hit shape of a path node placed by `placement`; `None` without path
/// geometry or with a degenerate matrix. `paint` is the node paint: a closed
/// region is only a hit area when [`has_visible_fill`].
#[must_use]
pub fn hit_shape(surface: &NodeSurface, paint: &Paint, placement: &Placement) -> Option<HitShape> {
    if let Some(stretched) = stretched_surface(surface, placement.rect.width, placement.rect.height)
    {
        return hit_shape(&stretched, paint, placement);
    }
    let scale = placement.length_scale();
    if !has_path_geometry(surface) || scale <= 0.0 || !scale.is_finite() {
        return None;
    }
    // An icon is picked by its box, as a picture is: its lines are too thin to aim at.
    if drawing_box_of(surface).is_some() {
        return None;
    }
    let geometry = path_geometry(surface);
    let map = |points: &[(f32, f32)]| -> Vec<(f32, f32)> {
        points.iter().copied().map(|p| placement.map(p)).collect()
    };
    let mut regions: Vec<Points> = if has_visible_fill(paint, surface) {
        geometry.regions.iter().map(|r| map(r)).collect()
    } else {
        Vec::new()
    };
    if fills_nonzero(surface) && regions.len() > 1 {
        regions = vec![joined(&regions)];
    }
    let mut polys = Vec::new();
    let mut discs = Vec::new();
    for stroke in surface.strokes.iter().flatten() {
        if !stroke.visible || stroke.thickness <= 0.0 || stroke.color.a == 0 {
            continue;
        }
        let (cap, join) = (parse_cap(&stroke.cap), parse_join(&stroke.join));
        let heads = headed(surface, stroke);
        for poly in heads.iter().flat_map(|heads| &heads.polys) {
            polys.push(map(poly));
        }
        for (center, radius) in heads.iter().flat_map(|heads| &heads.discs) {
            let (x, y) = placement.map(*center);
            discs.push((x, y, radius * scale));
        }
        for sub in heads
            .as_ref()
            .map_or(&geometry.subpaths, |heads| &heads.runs)
        {
            let one_sided =
                sub.aligned && matches!(stroke.align, StrokeAlign::Inner | StrokeAlign::Outer);
            let half = if one_sided {
                stroke.thickness * scale
            } else {
                stroke.thickness * scale / 2.0
            }
            .max(HIT_MIN_TOLERANCE);
            for shape in stroke_shapes(&map(&sub.points), sub.closed, half, cap, join) {
                match shape {
                    Piece::Poly(points) => polys.push(points),
                    Piece::Disc((cx, cy), r) => discs.push((cx, cy, r)),
                }
            }
        }
    }
    Some(HitShape {
        regions,
        polys,
        discs,
    })
}

/// Paint filled regions and stroked runs of a path node (identity placement).
#[allow(clippy::too_many_arguments)]
pub fn paint_path(
    buf: &mut [u8],
    width: u32,
    height: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    paint: &Paint,
    surface: &NodeSurface,
    clip: Option<Geometry>,
) {
    paint_path_placed(
        buf,
        width,
        height,
        (x, y, w, h),
        &Placement::identity(x, y, w, h),
        paint,
        surface,
        Clip {
            rect: clip,
            ..Clip::default()
        },
    );
}

/// Pixels touched by `bounds` (left, right, top, bottom), grown by `grow`.
pub(crate) fn pixel_range(
    (min_x, max_x, min_y, max_y): (f32, f32, f32, f32),
    grow: f32,
    (width, height): (u32, u32),
) -> PixelArea {
    (
        (min_x - grow).floor().max(0.0) as u32,
        (min_y - grow).floor().max(0.0) as u32,
        ((max_x + grow).ceil().max(0.0) as u32).min(width),
        ((max_y + grow).ceil().max(0.0) as u32).min(height),
    )
}

pub(crate) type Points = Vec<(f32, f32)>;

/// The inside of closed rings. With `together`, as `surface.fill_rule` asks, rings cut holes into
/// each other; otherwise each one is filled by itself.
fn inside_of(rings: &[Points], together: bool, area: PixelArea) -> Mask {
    if together {
        Mask::of_outlines(rings, area)
    } else {
        Mask::of_rings(rings, area)
    }
}

/// A circle head as a ring, for its grown shadow.
pub(crate) fn circle_ring((cx, cy): (f32, f32), radius: f32) -> Points {
    (0..64_u8)
        .map(|i| {
            let angle = f32::from(i) / 64.0 * std::f32::consts::TAU;
            (cx + radius * angle.cos(), cy + radius * angle.sin())
        })
        .collect()
}

/// Rings that are filled together as one ring, so that a hole is one to a point test too. Each
/// goes round from its start back to it; the ways between the starts are walked twice, once in each
/// direction, and count for nothing.
fn joined(rings: &[Points]) -> Points {
    let mut out: Points = rings
        .iter()
        .flat_map(|ring| ring.iter().chain(ring.first()).copied())
        .collect();
    let starts: Vec<(f32, f32)> = rings
        .iter()
        .filter_map(|ring| ring.first().copied())
        .collect();
    out.extend(starts.iter().rev().skip(1));
    out
}

/// Pixels of the closed rings grown by `spread` px (shrunk when negative).
fn spread_rings(rings: &[Points], together: bool, spread: f32, area: PixelArea) -> Mask {
    let mask = inside_of(rings, together, area);
    if spread == 0.0 {
        return mask;
    }
    let edge: Vec<Piece> = rings
        .iter()
        .flat_map(|ring| stroke_shapes(ring, true, spread.abs(), Cap::Butt, Join::Round))
        .collect();
    let edge = Mask::of_pieces(&edge, area);
    if spread > 0.0 {
        mask.combine(&edge, u8::max)
    } else {
        mask.combine(&edge, |inside, edge| inside.min(255 - edge))
    }
}

/// The paint and the surface that give everything a drawing has ink on: its closed regions, whether
/// they are filled or not, and its strokes. A line drawing on a grid has its lines only.
#[must_use]
pub fn whole_ink(surface: &NodeSurface) -> (Paint, NodeSurface) {
    let paint = Paint::Solid {
        r: 0,
        g: 0,
        b: 0,
        a: 255,
    };
    let strokes = surface.strokes.as_ref().map(|strokes| {
        let line = |stroke: &StrokeLayer| StrokeLayer {
            color: Rgba {
                a: 255,
                ..stroke.color
            },
            paint: None,
            ..stroke.clone()
        };
        strokes.iter().map(line).collect()
    });
    let look = NodeSurface {
        curves: surface.curves.clone(),
        network: surface.network.clone(),
        path_open: surface.path_open,
        path_box: surface.path_box.clone(),
        computed_outline: surface.computed_outline,
        drawing_box: surface.drawing_box.clone(),
        fill_rule: surface.fill_rule.clone(),
        strokes,
        ..NodeSurface::default()
    };
    (paint, look)
}

/// The inside of `rings`, narrowed by `by` along the `rim` they have together.
fn narrowed(
    rings: &[Points],
    rim: &[(Points, bool)],
    together: bool,
    by: f32,
    area: PixelArea,
) -> Mask {
    if by <= 0.0 {
        return inside_of(rings, together, area);
    }
    let edge: Vec<Piece> = rim
        .iter()
        .flat_map(|(points, closed)| stroke_shapes(points, *closed, by, Cap::Round, Join::Round))
        .collect();
    let edge = Mask::of_pieces(&edge, area);
    inside_of(rings, together, area).combine(&edge, |inside, edge| inside.min(255 - edge))
}

/// How the shape of a path is laid on a grid of pixels: moved by `by`, then `step` pixels of the
/// canvas to one of the grid.
#[derive(Clone, Copy)]
struct Laid {
    by: (f32, f32),
    step: f32,
}

/// Standard deviation, in pixels of its grid, that a soft shadow is worked out with at least before
/// the grid gets coarser. The blur leaves nothing finer in it.
const SOFT_DETAIL: f32 = 4.0;

/// A blurred silhouette of a path.
struct Soft {
    /// The canvas pixel the grid begins at.
    from: (i64, i64),
    size: (usize, usize),
    step: usize,
    values: Vec<f32>,
}

impl Soft {
    /// The silhouette that `shape` draws, blurred by `blur` px, for the canvas pixels `seen`.
    fn new(
        offset: (f32, f32),
        blur: f32,
        seen: PixelArea,
        shape: impl Fn(Laid, PixelArea) -> Mask,
    ) -> Self {
        let sigma = blur.max(0.0) / 2.0;
        let step = ((sigma / SOFT_DETAIL) as usize).max(1);
        // What lies this far beyond the pixels asked for still shines into them.
        let room = (blur_reach(blur) as usize).div_ceil(step) + 1;
        let from = |edge: u32| i64::from(edge) - (room * step) as i64;
        let long = |a: u32, b: u32| (b.saturating_sub(a) as usize).div_ceil(step) + 2 * room;
        let size = (long(seen.0, seen.2), long(seen.1, seen.3));
        let from = (from(seen.0), from(seen.1));
        let laid = Laid {
            by: (offset.0 - from.0 as f32, offset.1 - from.1 as f32),
            step: step as f32,
        };
        let mut values = shape(laid, (0, 0, size.0 as u32, size.1 as u32)).values();
        soften(&mut values, size, sigma / step as f32);
        Self {
            from,
            size,
            step,
            values,
        }
    }

    /// Coverage `0..=1` of a canvas pixel.
    fn at(&self, px: u32, py: u32) -> f32 {
        let place = |pixel: u32, from: i64| {
            let at = (i64::from(pixel) - from) as f32;
            ((at + 0.5) / self.step as f32 - 0.5).max(0.0)
        };
        let (x, y) = (place(px, self.from.0), place(py, self.from.1));
        let value = |x: usize, y: usize| {
            if x < self.size.0 && y < self.size.1 {
                self.values[y * self.size.0 + x]
            } else {
                0.0
            }
        };
        let (col, row) = (x as usize, y as usize);
        if self.step == 1 {
            return value(col, row);
        }
        let (u, v) = (x - col as f32, y - row as f32);
        let across = |row| value(col, row) * (1.0 - u) + value(col + 1, row) * u;
        across(row) * (1.0 - v) + across(row + 1) * v
    }
}

/// The silhouette of a drop shadow.
enum Shade {
    Hard(Mask),
    Soft(Soft),
}

impl Shade {
    fn at(&self, px: u32, py: u32) -> f32 {
        match self {
            Self::Hard(mask) => mask.at(px, py),
            Self::Soft(soft) => soft.at(px, py),
        }
    }
}

/// Paint a path node placed by `placement`.
///
/// Order: outer shadows, fills, strokes, inner shadows. Fills follow the node's fill stack
/// (or its solid paint); `fill_box` is the canvas box used for gradient `u,v`.
/// Strokes use the visible stroke layers: inner and outer alignment apply only
/// to closed runs (an open run, or any run when `path_open` is set, falls back
/// to center, as the core rule that rejects inner/outer on open paths
/// expects); caps, joins and dashes follow the layer. A path with no visible
/// stroke paints no line.
///
/// Edges of fills, strokes and shadows are smooth: a pixel on an edge is painted by the part of it
/// that is covered.
///
/// Drop shadows (`kind: "outer"`) use the silhouette of the visible fills and
/// strokes, moved by the offset (canvas axes, scaled by the matrix) and grown
/// by `spread`, in the shadow color, blurred with a Gaussian of `blur / 2`. The
/// shadow is not drawn where the node's own fill covers it. An inner shadow is
/// what the same silhouette, moved and narrowed by `spread`, leaves free; it lies
/// on the ink of the fills and strokes, whose see-through part stays.
#[allow(clippy::too_many_arguments)]
pub fn paint_path_placed(
    buf: &mut [u8],
    width: u32,
    height: u32,
    fill_box: (f32, f32, f32, f32),
    placement: &Placement,
    paint: &Paint,
    surface: &NodeSurface,
    clip: Clip<'_>,
) {
    let local = placement.rect;
    if let Some((fitted, paint)) = fit_drawing(surface, paint, local.width, local.height) {
        paint_path_placed(
            buf, width, height, fill_box, placement, &paint, &fitted, clip,
        );
        return;
    }
    // Points written for another size are drawn times box/path_box (`paint.path-box.1`).
    if let Some(stretched) = stretched_surface(surface, local.width, local.height) {
        paint_path_placed(
            buf, width, height, fill_box, placement, paint, &stretched, clip,
        );
        return;
    }
    let (x, y, w, h) = fill_box;
    let scale = placement.length_scale();
    if scale <= 0.0 || !scale.is_finite() {
        return;
    }
    let together = fills_nonzero(surface);
    let geometry = path_geometry(surface);
    let still = Laid {
        by: (0.0, 0.0),
        step: 1.0,
    };
    let place = |points: &[(f32, f32)], laid: Laid| -> Points {
        let placed = points.iter().map(|p| placement.map(*p));
        placed
            .map(|(x, y)| ((x + laid.by.0) / laid.step, (y + laid.by.1) / laid.step))
            .collect()
    };
    let regions =
        |laid: Laid| -> Vec<Points> { geometry.regions.iter().map(|r| place(r, laid)).collect() };
    let placed_runs = |runs: &[Subpath], laid: Laid| -> Vec<Subpath> {
        let moved = runs.iter().map(|s| Subpath {
            points: place(&s.points, laid),
            ..*s
        });
        moved.collect()
    };
    let subpaths = |laid: Laid| placed_runs(&geometry.subpaths, laid);
    // The pieces of the heads of a stroke, placed.
    let head_pieces = |heads: &Headed, laid: Laid| -> Vec<Piece> {
        let discs = heads.discs.iter().map(|(center, radius)| {
            let (x, y) = place(&[*center], laid)[0];
            Piece::Disc((x, y), radius * scale / laid.step)
        });
        let polys = heads.polys.iter();
        polys
            .map(|poly| Piece::Poly(place(poly, laid)))
            .chain(discs)
            .collect()
    };
    // The heads of a stroke as an area of their own, grown by `spread` px of the grid.
    let head_shape = |heads: &Headed, spread: f32, laid: Laid, area: PixelArea| -> Mask {
        let rings: Vec<Points> = heads
            .polys
            .iter()
            .cloned()
            .chain(heads.discs.iter().map(|(c, r)| circle_ring(*c, *r)))
            .map(|ring| place(&ring, laid))
            .collect();
        spread_rings(&rings, false, spread, area)
    };
    let strokes: Vec<&StrokeLayer> = surface
        .strokes
        .iter()
        .flatten()
        .filter(|s| s.visible && s.thickness > 0.0 && (s.color.a > 0 || s.paint.is_some()))
        .collect();
    let rings = if has_visible_fill(paint, surface) {
        regions(still)
    } else {
        Vec::new()
    };
    let runs = subpaths(still);
    // Pixels that anything within `margin` px of the path, moved by `offset`, may touch.
    let around = |margin: f32, (dx, dy): (f32, f32)| {
        let points = runs.iter().flat_map(|run| &run.points);
        let mut all = bounds(&[]);
        for (px, py) in points {
            all.0 = all.0.min(px + dx);
            all.1 = all.1.max(px + dx);
            all.2 = all.2.min(py + dy);
            all.3 = all.3.max(py + dy);
        }
        clip.limit(pixel_range(all, margin, (width, height)))
    };
    // How far a stroke reaches: its joins and caps can stand out further than its width.
    let reach = |thickness: f32| (thickness * scale).max(0.0) * (MITER_LIMIT + 1.0);
    let widest = strokes.iter().map(|s| s.thickness).fold(0.0, f32::max);

    let own = around(0.0, (0.0, 0.0));
    let fill = inside_of(&rings, together, own);
    // The fills and strokes as one shape, wider by `spread` or narrower when that is negative.
    let silhouette = |spread: f32, laid: Laid, area: PixelArea| -> Mask {
        let scale = scale / laid.step;
        let filled = !rings.is_empty();
        let runs = subpaths(laid);
        let grown = |stroke: &StrokeLayer, thickness: f32| StrokeLayer {
            thickness,
            ..stroke.clone()
        };
        let lines = |runs: &[Subpath], stroke: &StrokeLayer| {
            if stroke.thickness > 0.0 && !runs.is_empty() {
                stroke_masks(runs, together, stroke, scale, area, Vec::new())
            } else {
                Vec::new()
            }
        };
        // A stroke beside the fill continues it; any other one lies over its edge.
        let over = |shape: Mask, (align, line): &(StrokeAlign, Mask)| {
            shape.combine(line, |a, b| match align {
                StrokeAlign::Outer => a.saturating_add(b),
                _ => a.max(b),
            })
        };
        if !filled || spread >= 0.0 {
            let body = if filled {
                spread_rings(&regions(laid), together, spread * scale, area)
            } else {
                Mask::of_rings(&[], area)
            };
            return strokes.iter().fold(body, |mut shape, stroke| {
                // Heads keep the size of the stroke that has them; `spread` grows their edge.
                let heads = headed(surface, stroke);
                if let Some(heads) = &heads {
                    let marks = head_shape(heads, spread * scale, laid, area);
                    shape = shape.combine(&marks, u8::max);
                }
                let wider = grown(stroke, stroke.thickness + 2.0 * spread);
                let lines = match &heads {
                    Some(heads) => lines(&placed_runs(&heads.runs, laid), &wider),
                    None => lines(&runs, &wider),
                };
                lines.iter().fold(shape, over)
            });
        }
        // Narrower: a fill and the lines around it are one shape, which gives way at its outer edge.
        let rim: Vec<(Points, bool)> = geometry
            .rim
            .iter()
            .map(|(points, closed)| (place(points, laid), *closed))
            .collect();
        let less = |by: f32| narrowed(&regions(laid), &rim, together, by * scale, area);
        let beyond = |stroke: &StrokeLayer| match surface.path_open {
            Some(true) => stroke.thickness / 2.0,
            _ => outside(stroke),
        };
        let (mut closed, open): (Vec<Subpath>, Vec<Subpath>) =
            runs.into_iter().partition(|run| run.closed);
        closed.iter_mut().for_each(|run| run.aligned = true);
        let widest = strokes
            .iter()
            .filter(|stroke| stroke.dash.is_empty() && beyond(stroke) > 0.0)
            .max_by(|a, b| beyond(a).total_cmp(&beyond(b)));
        let edge = widest.map_or(0.0, |stroke| beyond(stroke)) + spread;
        let mut shape = less((-edge).max(0.0));
        if let (true, Some(stroke)) = (edge > 0.0, widest) {
            let around = StrokeLayer {
                align: StrokeAlign::Center,
                ..grown(stroke, 2.0 * edge)
            };
            shape = lines(&closed, &around).iter().fold(shape, over);
        }
        for stroke in &strokes {
            let wider = grown(stroke, stroke.thickness + 2.0 * spread);
            let loose = match headed(surface, stroke) {
                Some(heads) => {
                    let marks = head_shape(&heads, spread * scale, laid, area);
                    shape = shape.combine(&marks, u8::max);
                    let mut runs = placed_runs(&heads.runs, laid);
                    runs.retain(|run| !run.closed);
                    lines(&runs, &wider)
                }
                None => lines(&open, &wider),
            };
            shape = loose.iter().fold(shape, over);
            if stroke.dash.is_empty() || beyond(stroke) <= 0.0 {
                continue;
            }
            // Along a dash the fill gives way by that much less, or the dash still stands out.
            let part = |align, thickness| StrokeLayer {
                align,
                ..grown(stroke, thickness)
            };
            let out = beyond(stroke) + spread;
            let held = less((-out).max(0.0));
            for (_, line) in lines(&closed, &part(StrokeAlign::Inner, -spread)) {
                shape = shape.combine(&line.combine(&held, u8::min), u8::max);
            }
            let beside = lines(&closed, &part(StrokeAlign::Outer, out));
            shape = beside.iter().fold(shape, over);
        }
        shape
    };
    let mut shadows: Vec<(Rgba, Shade)> = Vec::new();
    let mut area = around(reach(widest), (0.0, 0.0));
    for shadow in surface.shadows.iter().flatten() {
        if !shadow.visible || shadow.kind != "outer" || shadow.color.a == 0 {
            continue;
        }
        let offset = (shadow.offset_x * scale, shadow.offset_y * scale);
        let spread = shadow.spread;
        let blur = shadow.blur * scale;
        let cast = around(
            reach(widest + 2.0 * spread.max(0.0)) + spread.max(0.0) * scale + blur_reach(blur),
            offset,
        );
        if cast.0 >= cast.2 || cast.1 >= cast.3 {
            continue;
        }
        let shade = if blur > 0.0 {
            Shade::Soft(Soft::new(offset, blur, cast, |laid, area| {
                silhouette(spread, laid, area)
            }))
        } else {
            let laid = Laid {
                by: offset,
                step: 1.0,
            };
            Shade::Hard(silhouette(spread, laid, cast))
        };
        area = (
            area.0.min(cast.0),
            area.1.min(cast.1),
            area.2.max(cast.2),
            area.3.max(cast.3),
        );
        shadows.push((clip.ink(shadow.color), shade));
    }
    let ink = around(reach(widest), (0.0, 0.0));
    let inner: Vec<(Rgba, Soft)> = surface
        .shadows
        .iter()
        .flatten()
        .filter(|shadow| shadow.visible && shadow.kind == "inner" && shadow.color.a > 0)
        .filter(|_| ink.0 < ink.2 && ink.1 < ink.3)
        .map(|shadow| {
            let offset = (shadow.offset_x * scale, shadow.offset_y * scale);
            let soft = Soft::new(offset, shadow.blur * scale, ink, |laid, area| {
                silhouette(-shadow.spread, laid, area)
            });
            (clip.ink(shadow.color), soft)
        })
        .collect();
    // An ink with the inner shadows on it. Every ink of a pixel takes them alike, which is the same
    // as shading what they give together.
    let shaded = |color: Rgba, px: u32, py: u32| {
        inner.iter().fold(color, |under, (shadow, shape)| {
            let part = f32::from(shadow.a) / 255.0 * (1.0 - shape.at(px, py));
            let mix =
                |s: u8, d: u8| (f32::from(s) * part + f32::from(d) * (1.0 - part) + 0.5) as u8;
            Rgba {
                r: mix(shadow.r, under.r),
                g: mix(shadow.g, under.g),
                b: mix(shadow.b, under.b),
                a: under.a,
            }
        })
    };
    let strokes: Vec<(std::rc::Rc<StrokeColor>, StrokeAlign, Mask)> = strokes
        .into_iter()
        .filter_map(|stroke| {
            // Like the fills of a path, the paint of its stroke is laid over its box on the canvas.
            let color = StrokeColor::of(stroke, surface, fill_box, scale, &clip)?;
            let area = around(reach(widest), (0.0, 0.0));
            let masks = match headed(surface, stroke) {
                Some(heads) => stroke_masks(
                    &placed_runs(&heads.runs, still),
                    together,
                    stroke,
                    scale,
                    area,
                    head_pieces(&heads, still),
                ),
                None => stroke_masks(&runs, together, stroke, scale, area, Vec::new()),
            };
            Some((color, masks))
        })
        .flat_map(|(color, masks)| {
            let color = std::rc::Rc::new(color);
            masks
                .into_iter()
                .map(move |(align, mask)| (color.clone(), align, mask))
        })
        .collect();

    if clip.shadows_only {
        // What a file takes as a picture: the drop shadows where the fill does not cover them
        // whole, and the inner shadows as a colour of their own, which lies on the ink.
        for py in area.1..area.3 {
            for px in area.0..area.2 {
                let let_through = clip.cover(px as f32 + 0.5, py as f32 + 0.5);
                if let_through <= 0.0 {
                    continue;
                }
                let mut ink_here = NO_INK;
                if fill.at(px, py) < 1.0 {
                    for (color, mask) in &shadows {
                        ink_here = source_over(ink_here, faded(*color, mask.at(px, py)));
                    }
                }
                if px >= ink.0 && px < ink.2 && py >= ink.1 && py < ink.3 {
                    for (color, shape) in &inner {
                        ink_here = source_over(ink_here, faded(*color, 1.0 - shape.at(px, py)));
                    }
                }
                let i = ((py * width + px) * 4) as usize;
                blend_over(&mut buf[i..i + 4], faded(ink_here, let_through));
            }
        }
        return;
    }
    let base = paint_rgba(paint);
    for py in area.1..area.3 {
        for px in area.0..area.2 {
            let (cx, cy) = (px as f32 + 0.5, py as f32 + 0.5);
            let let_through = clip.cover(cx, cy);
            if let_through <= 0.0 {
                continue;
            }
            let mut split = Split {
                inside: None,
                beside: None,
                cover: fill.at(px, py),
            };
            if split.cover > 0.0 {
                let u = if w == 0.0 { 0.0 } else { (cx - x) / w };
                let v = if h == 0.0 { 0.0 } else { (cy - y) / h };
                split.inside =
                    apply_fills(base, surface, u, v, (w, h)).map(|c| shaded(clip.ink(c), px, py));
            }
            if split.cover < 1.0 {
                for (color, mask) in &shadows {
                    let ink = faded(*color, mask.at(px, py));
                    if ink.a > 0 {
                        split.beside =
                            Some(split.beside.map_or(ink, |under| source_over(under, ink)));
                    }
                }
            }
            for (color, align, mask) in &strokes {
                let covered = mask.at(px, py);
                if covered > 0.0 {
                    split.stroke(shaded(color.at(cx, cy, &clip), px, py), covered, *align);
                }
            }
            let i = ((py * width + px) * 4) as usize;
            blend_over(&mut buf[i..i + 4], split.join(let_through));
        }
    }
}

/// The geometry of one stroke layer.
pub(crate) struct StrokePieces {
    /// The pieces of the runs that are stroked along their middle.
    pub centred: Vec<Piece>,
    /// What is stroked on one side: the loops it is cut along, with pieces of twice the width.
    pub cut: Vec<(Vec<Points>, Vec<Piece>)>,
}

/// The pieces of one stroke layer of runs `scale` times their own size. Loops that cut holes into
/// each other, as `together` says, are one shape.
pub(crate) fn stroke_pieces(
    subpaths: &[Subpath],
    together: bool,
    stroke: &StrokeLayer,
    scale: f32,
) -> StrokePieces {
    let (cap, join) = (parse_cap(&stroke.cap), parse_join(&stroke.join));
    let dash: Vec<f32> = stroke.dash.iter().map(|d| d * scale).collect();
    let pieces = |sub: &Subpath, half: f32| -> Vec<Piece> {
        match dash_pieces(&sub.points, sub.closed, &dash) {
            Some(runs) => runs
                .iter()
                .flat_map(|run| stroke_shapes(run, false, half, cap, join))
                .collect(),
            None => stroke_shapes(&sub.points, sub.closed, half, cap, join),
        }
    };
    let width = stroke.thickness * scale;
    let one_sided = |sub: &Subpath| sub.aligned && stroke.align != StrokeAlign::Center;
    let loops: Vec<Vec<&Subpath>> = if together {
        vec![subpaths.iter().filter(|sub| one_sided(sub)).collect()]
    } else {
        let each = subpaths.iter().filter(|sub| one_sided(sub));
        each.map(|sub| vec![sub]).collect()
    };
    StrokePieces {
        centred: subpaths
            .iter()
            .filter(|sub| !one_sided(sub))
            .flat_map(|sub| pieces(sub, width / 2.0))
            .collect(),
        // A stroke on one side of a loop is one of twice the width, cut along the loop.
        cut: loops
            .iter()
            .filter(|shape| !shape.is_empty())
            .map(|shape| {
                let around = shape.iter().flat_map(|sub| pieces(sub, width)).collect();
                let points = shape.iter().map(|sub| sub.points.clone()).collect();
                (points, around)
            })
            .collect(),
    }
}

/// Coverage of one stroke layer in `area`: the runs that follow the alignment of the stroke, and the
/// ones that are always centred.
fn stroke_masks(
    subpaths: &[Subpath],
    together: bool,
    stroke: &StrokeLayer,
    scale: f32,
    area: PixelArea,
    heads: Vec<Piece>,
) -> Vec<(StrokeAlign, Mask)> {
    let StrokePieces {
        mut centred,
        cut: loops,
    } = stroke_pieces(subpaths, together, stroke, scale);
    // The heads are one coverage with the line, so a transparent colour is not doubled.
    centred.extend(heads);
    let mut masks = Vec::new();
    if !centred.is_empty() {
        masks.push((StrokeAlign::Center, Mask::of_pieces(&centred, area)));
    }
    let mut cut: Option<(Mask, Mask)> = None;
    for (points, around) in loops {
        let both = Mask::of_pieces(&around, area);
        let ring = inside_of(&points, together, area);
        let inner = stroke.align == StrokeAlign::Inner;
        // In a pixel the end of a dash crosses the loop, so the shares multiply.
        let side = both.combine(&ring, |stroke, inside| {
            let beside = if inner { inside } else { 255 - inside };
            ((u32::from(stroke) * u32::from(beside) + 127) / 255) as u8
        });
        cut = Some(match cut {
            Some((others, loops)) => (
                others.beside(&loops, &side, &ring),
                loops.combine(&ring, u8::saturating_add),
            ),
            None => (side, ring),
        });
    }
    masks.extend(cut.map(|(mask, _)| (stroke.align, mask)));
    masks
}

/// The pieces of a line of half width `half` around every closed outline.
pub(crate) fn outline_pieces(outlines: &[Points], half: f32, join: &str) -> Vec<Piece> {
    let join = parse_join(join);
    outlines
        .iter()
        .flat_map(|outline| stroke_shapes(outline, true, half, Cap::Butt, join))
        .collect()
}

/// Points per rounded corner of a box outline, more for a large one; an ellipse has four such
/// corners.
const CORNER_SEGMENTS: usize = 24;

/// The four corners of a rounded box as polylines, clockwise: top left, top right, bottom right,
/// bottom left. A corner has a horizontal and a vertical radius; a sharp one is a single point. With
/// `halves`, a curve has an even number of steps, so that its middle is one of its points, and a
/// corner with one radius of nothing is sharp.
fn corner_arcs(
    (x, y, w, h): (f32, f32, f32, f32),
    radii: [(f32, f32); 4],
    halves: bool,
) -> [Points; 4] {
    let [tl, tr, br, bl] = radii;
    // (arc centre, radii, angle at which the arc starts in quarter turns from the top, the corner)
    [
        ((x + tl.0, y + tl.1), tl, 3.0_f32, (x, y)),
        ((x + w - tr.0, y + tr.1), tr, 0.0, (x + w, y)),
        ((x + w - br.0, y + h - br.1), br, 1.0, (x + w, y + h)),
        ((x + bl.0, y + h - bl.1), bl, 2.0, (x, y + h)),
    ]
    .map(|(centre, radius, quarter, corner)| {
        if radius.0 <= 0.0 || (halves && radius.1 <= 0.0) {
            return vec![if halves { corner } else { centre }];
        }
        // An arc of `a` lies `r * a * a / 8` from its chord.
        let turn = (8.0 * FLATNESS / radius.0.max(radius.1)).sqrt();
        let mut steps = ((std::f32::consts::FRAC_PI_2 / turn).ceil() as usize)
            .clamp(CORNER_SEGMENTS, MAX_CURVE_SEGMENTS);
        if halves {
            steps = steps.next_multiple_of(2);
        }
        (0..=steps)
            .map(|i| {
                let part = i as f32 / steps as f32;
                let angle = (quarter + part) * std::f32::consts::FRAC_PI_2;
                (
                    centre.0 + radius.0 * angle.sin(),
                    centre.1 - radius.1 * angle.cos(),
                )
            })
            .collect()
    })
}

fn without_repeats(mut points: Points) -> Points {
    points.dedup_by(|a, b| same_point(*a, *b));
    if points.len() > 1 && same_point(points[0], points[points.len() - 1]) {
        points.pop();
    }
    points
}

/// Outline of a box shape, clockwise from the top edge's left end.
fn box_outline(shape: &BoxShape) -> Vec<(f32, f32)> {
    let (x, y, w, h) = (shape.x, shape.y, shape.w, shape.h);
    let radii: [(f32, f32); 4] = if shape.ellipse {
        [(w / 2.0, h / 2.0); 4]
    } else {
        shape.radii.map(|r| (r, r))
    };
    let [tl, tr, br, bl] = corner_arcs((x, y, w, h), radii, false);
    let mut points = vec![(x + radii[0].0, y)];
    for arc in [tr, br, bl, tl] {
        points.extend(arc);
    }
    without_repeats(points)
}

/// The corners of a box whose sides are moved outwards by `by` px each (top, right, bottom, left;
/// inwards when negative), as CSS draws the edges of a border: a corner between sides moved by
/// different amounts is elliptical. `None` when nothing is left of the box.
fn moved_sides(shape: &BoxShape, by: [f32; 4]) -> Option<[Points; 4]> {
    let [top, right, bottom, left] = by;
    let (x, y) = (shape.x - left, shape.y - top);
    let (w, h) = (shape.w + left + right, shape.h + top + bottom);
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let radius = |r: f32, by: f32| {
        if r <= 0.0 {
            0.0
        } else if by >= 0.0 {
            r + by
        } else {
            (r + by).max(0.0)
        }
    };
    let [tl, tr, br, bl] = shape.radii;
    let radii = [
        (radius(tl, left), radius(tl, top)),
        (radius(tr, right), radius(tr, top)),
        (radius(br, right), radius(br, bottom)),
        (radius(bl, left), radius(bl, bottom)),
    ];
    Some(corner_arcs((x, y, w, h), radii, true))
}

fn length_of(points: &[(f32, f32)]) -> f32 {
    points
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .sum()
}

/// The stretch of a polyline between two lengths along it; one point when they are the same.
fn slice(points: &[(f32, f32)], from: f32, to: f32) -> Points {
    let mut out = Points::new();
    let mut at = 0.0;
    for w in points.windows(2) {
        let (a, b) = (w[0], w[1]);
        let length = (b.0 - a.0).hypot(b.1 - a.1);
        let end = at + length;
        if end >= from && at <= to && length > 0.0 {
            let on = |s: f32| {
                let t = ((s - at) / length).clamp(0.0, 1.0);
                (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
            };
            if out.is_empty() {
                out.push(on(from));
            }
            out.push(on(to.min(end)));
        }
        at = end;
    }
    out.dedup_by(|a, b| same_point(*a, *b));
    out
}

/// The dashes of a side `length` long: half a dash at each end, a whole number of periods between,
/// the gaps stretched to fit. `None` when the side is too short for a gap: it is then solid.
fn fitted_dashes(length: f32, dash: &[f32]) -> Option<Vec<(f32, f32)>> {
    let mut pattern: Vec<f32> = dash.to_vec();
    if pattern.len() % 2 == 1 {
        pattern.extend_from_slice(dash);
    }
    let on: f32 = pattern.iter().step_by(2).sum();
    let off: f32 = pattern.iter().skip(1).step_by(2).sum();
    if !(on.is_finite() && off.is_finite()) || off <= 0.0 || pattern.iter().any(|d| *d < 0.0) {
        return None;
    }
    let mut count = (length / (on + off)).round().max(1.0);
    while length / count <= on && count > 1.0 {
        count -= 1.0;
    }
    let stretch = (length / count - on) / off;
    if stretch <= 0.0 || count * pattern.len() as f32 / 2.0 > MAX_DASH_PIECES as f32 {
        return None;
    }
    let mut dashes = Vec::new();
    let mut at = -pattern[0] / 2.0;
    for _ in 0..count as usize {
        for pair in pattern.chunks(2) {
            dashes.push((at.max(0.0), (at + pair[0]).min(length)));
            at += pair[0] + pair[1] * stretch;
        }
    }
    dashes.push((length - pattern[0] / 2.0, length));
    Some(dashes)
}

/// The dash lines of the chosen sides (top, right, bottom, left) along the middle line `arcs`.
fn side_dashes(
    arcs: &[Points; 4],
    chosen: [bool; 4],
    dash: &[f32],
    fit: bool,
) -> Vec<(Points, bool)> {
    // Side `k` runs from the middle of corner `k` to the middle of the next one.
    let side = |k: usize| -> Points {
        let (from, to) = (&arcs[k], &arcs[(k + 1) % 4]);
        let mut points: Points = from[from.len() / 2..].to_vec();
        points.extend_from_slice(&to[..=to.len() / 2]);
        points.dedup_by(|a, b| same_point(*a, *b));
        points
    };
    if !fit {
        // Every unbroken run of chosen sides is one line.
        let mut lines = Vec::new();
        if chosen.iter().all(|c| *c) {
            let all = (0..4).flat_map(side).collect::<Points>();
            lines.push((without_repeats(all), true));
        } else {
            for start in (0..4).filter(|k| chosen[*k] && !chosen[(k + 3) % 4]) {
                let mut run: Points = (start..start + 4)
                    .take_while(|k| chosen[k % 4])
                    .flat_map(|k| side(k % 4))
                    .collect();
                run.dedup_by(|a, b| same_point(*a, *b));
                lines.push((run, false));
            }
        }
        return lines
            .into_iter()
            .flat_map(
                |(points, closed)| match dash_pieces(&points, closed, dash) {
                    Some(pieces) => pieces.into_iter().map(|p| (p, false)).collect(),
                    None => vec![(points, closed)],
                },
            )
            .collect();
    }
    // The dashes of each side by itself; two half dashes that meet in a corner are one line.
    let mut lines: Vec<(Points, bool)> = Vec::new();
    let mut ends: [Option<usize>; 4] = [None; 4];
    let mut starts: [Option<usize>; 4] = [None; 4];
    for k in (0..4).filter(|k| chosen[*k]) {
        let points = side(k);
        let length = length_of(&points);
        let dashes = fitted_dashes(length, dash).unwrap_or_else(|| vec![(0.0, length)]);
        let first = lines.len();
        lines.extend(
            dashes
                .iter()
                .map(|(from, to)| (slice(&points, *from, *to), false)),
        );
        if lines.len() > first {
            starts[k] = Some(first);
            ends[k] = Some(lines.len() - 1);
        }
    }
    let mut joined: Vec<usize> = Vec::new();
    for (k, end) in ends.into_iter().enumerate() {
        let (Some(last), Some(first)) = (end, starts[(k + 1) % 4]) else {
            continue;
        };
        if last == first {
            continue;
        }
        let tail = lines[first].0.clone();
        // The corner before this side may have been joined onto its only dash already.
        lines[last].0.extend(tail);
        lines[last].0.dedup_by(|a, b| same_point(*a, *b));
        joined.push(first);
    }
    lines
        .into_iter()
        .enumerate()
        .filter(|(i, _)| !joined.contains(i))
        .map(|(_, line)| line)
        .collect()
}

/// The band of a stroke of chosen sides or with dashes on the corners, in canvas px.
pub(crate) struct SideInk {
    pub outer: Points,
    pub inner: Option<Points>,
    /// The dashes that the band is cut to; `None` for a solid band.
    pub dashes: Option<Vec<Piece>>,
}

/// The geometry of a stroke of chosen sides or with dashes on the corners (`paint.strokes.2`), or
/// `None` for any other stroke. The band is what lies between the box moved out and the box moved
/// in on the chosen sides only, so it is the border CSS draws.
pub(crate) fn side_ink(
    shape: &BoxShape,
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
) -> Option<SideInk> {
    let fit = stroke.dash_fit.as_deref() == Some("corners") && stroke.dash.iter().any(|d| *d > 0.0);
    if shape.ellipse || (stroke.sides.is_none() && !fit) {
        return None;
    }
    let chosen = [
        StrokeSide::Top,
        StrokeSide::Right,
        StrokeSide::Bottom,
        StrokeSide::Left,
    ]
    .map(|side| {
        stroke
            .sides
            .as_ref()
            .is_none_or(|sides| sides.contains(&side))
    });
    let (inward, outward) = match stroke.align {
        StrokeAlign::Inner => (stroke.thickness, 0.0),
        StrokeAlign::Outer => (0.0, stroke.thickness),
        StrokeAlign::Center => (stroke.thickness / 2.0, stroke.thickness / 2.0),
    };
    let by = |amount: f32| chosen.map(|c| if c { amount } else { 0.0 });
    let place = |points: Points| -> Points {
        match matrix {
            Some(m) => points.iter().map(|p| m.point(p.0, p.1)).collect(),
            None => points,
        }
    };
    let ring = |amount: f32| -> Option<Points> {
        let arcs = moved_sides(shape, by(amount))?;
        Some(place(without_repeats(arcs.into_iter().flatten().collect())))
    };
    let mut ink = SideInk {
        outer: ring(outward)?,
        inner: ring(-inward),
        dashes: None,
    };
    if stroke.dash.iter().all(|d| *d <= 0.0) {
        return Some(ink);
    }
    let middle = moved_sides(shape, by((outward - inward) / 2.0))?;
    let cap = parse_cap(&stroke.cap);
    let half = stroke.thickness * matrix.map_or(1.0, Transform::length_scale) / 2.0;
    ink.dashes = Some(
        side_dashes(&middle, chosen, &stroke.dash, fit)
            .into_iter()
            .flat_map(|(line, closed)| stroke_shapes(&place(line), closed, half, cap, Join::Miter))
            .collect(),
    );
    Some(ink)
}

/// Coverage of a [`side_ink`] stroke.
pub(crate) fn box_sides(
    shape: &BoxShape,
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
    (width, height): (u32, u32),
    clip: Clip<'_>,
) -> Option<Mask> {
    let ink = side_ink(shape, matrix, stroke)?;
    let scale = matrix.map_or(1.0, Transform::length_scale);
    let area = clip.limit(pixel_range(
        bounds(&ink.outer),
        1.0 + stroke.thickness * scale,
        (width, height),
    ));
    let mut band = Mask::of_rings(std::slice::from_ref(&ink.outer), area);
    if let Some(inner) = &ink.inner {
        let inner = Mask::of_rings(std::slice::from_ref(inner), area);
        band = band.combine(&inner, u8::saturating_sub);
    }
    let Some(pieces) = ink.dashes else {
        return Some(band);
    };
    let dashes = Mask::of_pieces(&pieces, area);
    Some(band.combine(&dashes, |band, dash| band.min(dash)))
}

/// The outline of a box as the run its dashes are measured on, or `None` when the stroke is a solid
/// line.
pub(crate) fn dash_run(
    shape: &BoxShape,
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
) -> Option<Subpath> {
    let outline = box_outline(shape);
    dash_pieces(&outline, true, &stroke.dash)?;
    let points = match matrix {
        Some(m) => outline.iter().map(|p| m.point(p.0, p.1)).collect(),
        None => outline,
    };
    Some(Subpath {
        points,
        closed: true,
        aligned: true,
    })
}

/// Coverage of a dashed stroke on a box, or `None` when the stroke is a solid line. Dashes start at
/// the left end of the top edge and run clockwise; their length is measured on the box outline.
pub(crate) fn box_dashes(
    shape: &BoxShape,
    matrix: Option<&Transform>,
    stroke: &StrokeLayer,
    (width, height): (u32, u32),
    clip: Clip<'_>,
) -> Option<Mask> {
    let run = dash_run(shape, matrix, stroke)?;
    let scale = matrix.map_or(1.0, Transform::length_scale);
    let area = clip.limit(pixel_range(
        bounds(&run.points),
        stroke.thickness * scale * (MITER_LIMIT + 1.0),
        (width, height),
    ));
    let masks = stroke_masks(&[run], false, stroke, scale, area, Vec::new());
    Some(
        masks
            .into_iter()
            .next()
            .map_or_else(|| Mask::of_rings(&[], area), |(_, mask)| mask),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::surface::{
        FillLayer, FillPaint, ShadowEffect, StrokeAlign, StrokeLayer, VectorEdge, VectorVertex,
    };

    #[test]
    fn ring_regions_flatten_with_opposite_winding() {
        let corners = lh_core::surface::CornerRadii {
            radii: [10.0, 10.0, 10.0, 10.0],
            smooth: 0.0,
            proportion_lock: false,
        };
        let mut stroke = red_stroke(true);
        stroke.thickness = 6.0;
        let surface = NodeSurface {
            corners: Some(corners.clone()),
            curves: Some(crate::surface_outline::box_curves(
                Some(&corners),
                80.0,
                80.0,
            )),
            strokes: Some(vec![stroke]),
            ..Default::default()
        };
        let result = crate::surface_outline::outline_stroke(&surface, 80.0, 80.0).unwrap();
        let filled = NodeSurface {
            curves: Some(
                result
                    .curves
                    .into_iter()
                    .map(|mut curve| {
                        for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
                            point.x += 10.0;
                            point.y += 10.0;
                        }
                        curve
                    })
                    .collect(),
            ),
            fill_rule: Some(serde_json::Value::String("nonzero".into())),
            fills: Some(vec![FillLayer {
                id: "f".into(),
                visible: true,
                opacity: 1.0,
                blend: "normal".into(),
                paint: FillPaint::Solid {
                    color: Rgba {
                        r: 255,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                },
            }]),
            ..Default::default()
        };
        let geometry = path_geometry(&filled);
        assert_eq!(
            geometry.regions.len(),
            2,
            "regions: {:?}",
            geometry.regions.len()
        );
        let area = |region: &Vec<(f32, f32)>| {
            region
                .iter()
                .zip(region.iter().cycle().skip(1))
                .map(|(a, b)| a.0 * b.1 - b.0 * a.1)
                .sum::<f32>()
        };
        let (outer, inner) = (&geometry.regions[0], &geometry.regions[1]);
        println!(
            "outer area {:.1} ({} pts), inner area {:.1} ({} pts)",
            area(outer),
            outer.len(),
            area(inner),
            inner.len()
        );
        assert!(area(outer).signum() != area(inner).signum());
        let separate = crate::coverage::Mask::of_contours(&geometry.regions, (0, 0, 100, 100));

        let separate_sum: f32 = (0..100u32)
            .flat_map(|y| (0..100u32).map(move |x| (x, y)))
            .map(|(x, y)| separate.at(x, y))
            .sum();
        println!("separate contours mask: coverage sum {separate_sum:.1}");
        let separate_covered = (0..100u32)
            .flat_map(|y| (0..100u32).map(move |x| (x, y)))
            .filter(|(x, y)| separate.at(*x, *y) > 0.5)
            .count();
        println!("separate contours mask: {separate_covered} covered, sum {separate_sum:.1}");
        assert!(
            (1750.0..=1900.0).contains(&separate_sum),
            "ring coverage sum {separate_sum}"
        );
        let joined_ring = joined(&geometry.regions);
        let mask = crate::coverage::Mask::of_outlines(&[joined_ring], (0, 0, 100, 100));
        let covered = (0..100u32)
            .flat_map(|y| (0..100u32).map(move |x| (x, y)))
            .filter(|(x, y)| mask.at(*x, *y) > 0.5)
            .count();
        let total = (0..100u32)
            .flat_map(|y| (0..100u32).map(move |x| (x, y)))
            .filter(|(x, y)| mask.at(*x, *y) > 0.0)
            .count();
        println!("joined mask: {covered} fully covered, {total} touched");
        assert!(
            (1750.0..=1900.0).contains(&(covered as f32)),
            "joined mask covers {covered}"
        );
    }

    fn px(buf: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    fn red_stroke(visible: bool) -> StrokeLayer {
        StrokeLayer {
            start_head: None,
            end_head: None,
            id: "s".into(),
            visible,
            thickness: 2.0,
            align: StrokeAlign::Center,
            cap: "butt".into(),
            join: "miter".into(),
            dash: vec![],
            color: Rgba {
                r: 255,
                g: 0,
                b: 0,
                a: 255,
            },
            dash_fit: None,
            paint: None,
            sides: None,
            color_token: None,
            color_opacity: None,
            width_token: None,
        }
    }

    fn v(x: f32, y: f32) -> Vec2 {
        Vec2 { x, y }
    }

    fn curve_surface(stroke_visible: bool) -> NodeSurface {
        NodeSurface {
            curves: Some(vec![CubicCurve {
                id: "c".into(),
                p0: v(0.0, 20.0),
                c1: v(10.0, 0.0),
                c2: v(30.0, 40.0),
                p1: v(40.0, 20.0),
            }]),
            strokes: Some(vec![red_stroke(stroke_visible)]),
            ..Default::default()
        }
    }

    fn paint(surface: &NodeSurface) -> Vec<u8> {
        let mut buf = vec![0_u8; 40 * 40 * 4];
        paint_into_test(&mut buf, surface);
        buf
    }

    fn paint_into_test(buf: &mut [u8], surface: &NodeSurface) {
        crate::surface_paint::paint_into(
            buf,
            40,
            40,
            0.0,
            0.0,
            40.0,
            40.0,
            lh_core::NodeKind::Rect,
            &Paint::Solid {
                r: 0,
                g: 0,
                b: 255,
                a: 255,
            },
            surface,
            None,
        );
    }

    #[test]
    fn ed31_curve_is_stroked_along_the_cubic_and_not_as_a_box() {
        let buf = paint(&curve_surface(true));
        // Endpoints and midpoint of the cubic are red.
        // Default butt caps: the stroke starts at the endpoint, so check t = 0.1 (3.28, 15.68).
        assert_eq!(px(&buf, 40, 3, 15)[0], 255);
        assert_eq!(px(&buf, 40, 20, 20)[0], 255);
        // Node body is not painted: the box paint (blue) and corners stay empty.
        assert_eq!(px(&buf, 40, 2, 2), [0, 0, 0, 0]);
        assert_eq!(px(&buf, 40, 38, 38), [0, 0, 0, 0]);
        let red = buf.chunks(4).filter(|p| p[0] == 255 && p[3] >= 128).count();
        assert!(red > 40 && red < 300, "red pixels {red}");
    }

    #[test]
    fn ed31_hidden_stroke_leaves_the_buffer_identical_to_baseline() {
        let hidden = paint(&curve_surface(false));
        assert!(hidden.iter().all(|b| *b == 0), "hidden stroke painted");
        let mut empty = curve_surface(true);
        empty.curves = Some(vec![]);
        // No path geometry: falls back to the box, so the buffer is the box paint.
        let boxed = paint(&empty);
        assert_eq!(px(&boxed, 40, 20, 20)[2], 255);
    }

    fn network(open: bool) -> NodeSurface {
        let vertex = |id: &str, x: f32, y: f32| VectorVertex {
            id: id.into(),
            x,
            y,
        };
        let edge = |id: &str, a: &str, b: &str| VectorEdge {
            id: id.into(),
            a: a.into(),
            b: b.into(),
        };
        NodeSurface {
            network: Some(VectorNetwork {
                vertices: vec![
                    vertex("a", 5.0, 5.0),
                    vertex("b", 35.0, 5.0),
                    vertex("c", 20.0, 35.0),
                ],
                edges: vec![
                    edge("e1", "a", "b"),
                    edge("e2", "b", "c"),
                    edge("e3", "c", "a"),
                ],
                regions: vec![VectorRegion {
                    id: "r".into(),
                    edge_ids: vec!["e1".into(), "e2".into(), "e3".into()],
                    open,
                }],
            }),
            fills: Some(vec![FillLayer {
                id: "f".into(),
                visible: true,
                opacity: 1.0,
                blend: "normal".into(),
                paint: FillPaint::Solid {
                    color: Rgba {
                        r: 0,
                        g: 200,
                        b: 0,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                },
            }]),
            strokes: Some(vec![red_stroke(true)]),
            ..Default::default()
        }
    }

    #[test]
    fn ed30_closed_region_is_filled_and_edges_are_stroked() {
        let buf = paint(&network(false));
        assert_eq!(px(&buf, 40, 20, 15), [0, 200, 0, 255], "interior filled");
        assert_eq!(px(&buf, 40, 20, 5)[0], 255, "edge e1 stroked");
        assert_eq!(
            px(&buf, 40, 2, 30),
            [0, 0, 0, 0],
            "outside the triangle is empty"
        );
    }

    #[test]
    fn ed30_open_region_is_not_filled_but_edges_stay_visible() {
        let closed = paint(&network(false));
        let open = paint(&network(true));
        assert_eq!(
            px(&open, 40, 20, 15),
            [0, 0, 0, 0],
            "open region has no fill"
        );
        assert_eq!(px(&open, 40, 20, 5)[0], 255, "edges still stroked");
        assert_ne!(closed, open);
    }

    #[test]
    fn ed30_moving_a_shared_vertex_moves_all_three_edges() {
        let mut moved = network(false);
        if let Some(net) = moved.network.as_mut() {
            net.vertices[0].x = 5.0;
            net.vertices[0].y = 30.0;
        }
        assert_ne!(paint(&network(false)), paint(&moved));
    }

    const RED: [u8; 4] = [255, 0, 0, 255];
    const EMPTY: [u8; 4] = [0, 0, 0, 0];

    fn stroke_with(
        thickness: f32,
        align: StrokeAlign,
        cap: &str,
        join: &str,
        dash: &[f32],
    ) -> StrokeLayer {
        StrokeLayer {
            thickness,
            align,
            cap: cap.into(),
            join: join.into(),
            dash: dash.to_vec(),
            ..red_stroke(true)
        }
    }

    fn paint_placed(surface: &NodeSurface, size: u32, rotation: f32, scale: f32) -> Vec<u8> {
        let mut buf = vec![0_u8; (size * size * 4) as usize];
        let placement = Placement {
            rect: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation,
            },
            transform: Transform::scale(scale, scale),
        };
        paint_path_placed(
            &mut buf,
            size,
            size,
            (0.0, 0.0, 40.0 * scale, 40.0 * scale),
            &placement,
            &Paint::Solid {
                r: 0,
                g: 0,
                b: 255,
                a: 255,
            },
            surface,
            Clip::default(),
        );
        buf
    }

    fn line(p0: (f32, f32), p1: (f32, f32)) -> CubicCurve {
        let third = |a: f32, b: f32, k: f32| a + (b - a) * k;
        CubicCurve {
            id: "l".into(),
            p0: v(p0.0, p0.1),
            c1: v(third(p0.0, p1.0, 1.0 / 3.0), third(p0.1, p1.1, 1.0 / 3.0)),
            c2: v(third(p0.0, p1.0, 2.0 / 3.0), third(p0.1, p1.1, 2.0 / 3.0)),
            p1: v(p1.0, p1.1),
        }
    }

    fn lines(curves: Vec<CubicCurve>, stroke: StrokeLayer) -> NodeSurface {
        NodeSurface {
            curves: Some(curves),
            strokes: Some(vec![stroke]),
            ..Default::default()
        }
    }

    fn square(align: StrokeAlign, path_open: Option<bool>) -> NodeSurface {
        square_box((10.0, 10.0, 30.0, 30.0), align, path_open)
    }

    fn square_box(
        (x0, y0, x1, y1): (f32, f32, f32, f32),
        align: StrokeAlign,
        path_open: Option<bool>,
    ) -> NodeSurface {
        let vertex = |id: &str, x: f32, y: f32| VectorVertex {
            id: id.into(),
            x,
            y,
        };
        let edge = |id: &str, a: &str, b: &str| VectorEdge {
            id: id.into(),
            a: a.into(),
            b: b.into(),
        };
        NodeSurface {
            network: Some(VectorNetwork {
                vertices: vec![
                    vertex("a", x0, y0),
                    vertex("b", x1, y0),
                    vertex("c", x1, y1),
                    vertex("d", x0, y1),
                ],
                edges: vec![
                    edge("e1", "a", "b"),
                    edge("e2", "b", "c"),
                    edge("e3", "c", "d"),
                    edge("e4", "d", "a"),
                ],
                regions: vec![VectorRegion {
                    id: "r".into(),
                    edge_ids: vec!["e1".into(), "e2".into(), "e3".into(), "e4".into()],
                    open: false,
                }],
            }),
            strokes: Some(vec![stroke_with(4.0, align, "butt", "miter", &[])]),
            path_open,
            ..Default::default()
        }
    }

    /// Strokes along the edge that two regions share: whole there, and no darker where the bands of
    /// both lie over each other beside it.
    #[test]
    fn strokes_of_regions_side_by_side_have_no_seam() {
        for align in [StrokeAlign::Inner, StrokeAlign::Outer] {
            let mut surface = square_box((5.5, 5.5, 20.4, 30.5), align, None);
            let right = square_box((20.4, 5.5, 35.5, 30.5), align, None);
            let network = surface.network.as_mut().unwrap();
            let mut other = right.network.unwrap();
            for vertex in &mut other.vertices {
                vertex.id += "2";
            }
            for edge in &mut other.edges {
                for name in [&mut edge.id, &mut edge.a, &mut edge.b] {
                    *name += "2";
                }
            }
            for region in &mut other.regions {
                region.id += "2";
                region.edge_ids.iter_mut().for_each(|id| *id += "2");
            }
            network.vertices.extend(other.vertices);
            network.edges.extend(other.edges);
            network.regions.extend(other.regions);
            let buf = paint_placed(&surface, 40, 0.0, 1.0);
            assert_eq!(px(&buf, 40, 20, 18), RED, "{align:?}: on the shared edge");
            // The top edge of the stroke, half a pixel, is the same beside the shared edge and over it.
            let row = if align == StrokeAlign::Inner { 5 } else { 1 };
            let alone = px(&buf, 40, 12, row);
            assert!(alone[3] > 100 && alone[3] < 155, "{align:?}: {alone:?}");
            for x in 17..24 {
                let here = px(&buf, 40, x, row);
                assert!(here[3].abs_diff(alone[3]) < 3, "{align:?} at {x}: {here:?}");
            }
        }
    }

    #[test]
    fn ed31_scale_moves_and_thickens_the_path() {
        let identity = paint_placed(&curve_surface(true), 80, 0.0, 1.0);
        let scaled = paint_placed(&curve_surface(true), 80, 0.0, 2.0);
        // Cubic midpoint (20,20) maps to (40,40) at scale 2.
        assert_eq!(px(&scaled, 80, 40, 40), RED);
        assert_eq!(px(&scaled, 80, 6, 31), RED, "t = 0.1 maps to (6.6, 31.4)");
        let count = |b: &[u8]| b.chunks(4).filter(|p| p[0] == 255 && p[3] == 255).count();
        assert!(
            count(&scaled) > count(&identity) * 3,
            "longer and thicker line"
        );
    }

    #[test]
    fn ed31_rotation_turns_the_path_about_the_box_center() {
        let buf = paint_placed(&network(true), 40, 90.0, 1.0);
        // Edge a-b (5,5)-(35,5) becomes the vertical line x = 35.
        assert_eq!(px(&buf, 40, 35, 20), RED);
        assert_eq!(px(&buf, 40, 20, 5), EMPTY, "old edge position is empty");
        let upright = paint_placed(&network(true), 40, 0.0, 1.0);
        assert_eq!(px(&upright, 40, 20, 5), RED);
    }

    #[test]
    fn ed31_stroke_alignment_inner_outer_center_on_a_closed_path() {
        let at = |align| paint_placed(&square(align, None), 40, 0.0, 1.0);
        let (inner, outer, center) = (
            at(StrokeAlign::Inner),
            at(StrokeAlign::Outer),
            at(StrokeAlign::Center),
        );
        // Left edge x = 10: pixel 11 is inside the loop, pixel 8 outside.
        assert_eq!(px(&inner, 40, 11, 20), RED);
        assert_eq!(px(&inner, 40, 8, 20), EMPTY);
        assert_eq!(px(&outer, 40, 8, 20), RED);
        assert_eq!(
            px(&outer, 40, 11, 20),
            [0, 0, 255, 255],
            "inside shows the paint"
        );
        assert_eq!(px(&center, 40, 11, 20), RED);
        assert_eq!(px(&center, 40, 8, 20), RED);
        assert_eq!(
            px(&center, 40, 5, 20),
            EMPTY,
            "center is 2 px each side only"
        );
    }

    #[test]
    fn ed31_inner_and_outer_fall_back_to_center_on_open_paths() {
        let open_line = |align| {
            lines(
                vec![line((5.0, 20.0), (35.0, 20.0))],
                stroke_with(4.0, align, "butt", "miter", &[]),
            )
        };
        for align in [StrokeAlign::Inner, StrokeAlign::Outer] {
            let buf = paint_placed(&open_line(align), 40, 0.0, 1.0);
            let center = paint_placed(&open_line(StrokeAlign::Center), 40, 0.0, 1.0);
            assert_eq!(buf, center, "open curve with {align:?} paints as center");
            assert_eq!(px(&buf, 40, 20, 18), RED);
            assert_eq!(px(&buf, 40, 20, 21), RED);
        }
        // A closed network flagged path_open is also painted centered.
        let flagged = paint_placed(&square(StrokeAlign::Outer, Some(true)), 40, 0.0, 1.0);
        let centered = paint_placed(&square(StrokeAlign::Center, Some(true)), 40, 0.0, 1.0);
        assert_eq!(flagged, centered);
        assert_eq!(px(&flagged, 40, 11, 20), RED, "inside the loop");
        assert_eq!(px(&flagged, 40, 8, 20), RED, "outside the loop");
        assert_eq!(
            px(&flagged, 40, 20, 29),
            RED,
            "closing edge d-a is still stroked"
        );
        // The core rule still rejects the same combination on the document.
        assert_eq!(square(StrokeAlign::Outer, Some(true)).path_open, Some(true));
    }

    #[test]
    fn ed31_caps_square_extends_round_rounds_butt_stops() {
        let at = |cap: &str| {
            paint_placed(
                &lines(
                    vec![line((10.0, 20.0), (30.0, 20.0))],
                    stroke_with(6.0, StrokeAlign::Center, cap, "miter", &[]),
                ),
                40,
                0.0,
                1.0,
            )
        };
        let (butt, square_cap, round) = (at("butt"), at("square"), at("round"));
        assert_eq!(px(&butt, 40, 8, 20), EMPTY);
        assert_eq!(px(&square_cap, 40, 8, 20), RED);
        assert_eq!(px(&round, 40, 8, 20), RED);
        // The corner pixel (7,17) is inside the square cap but outside the round cap.
        assert_eq!(px(&square_cap, 40, 7, 17), RED);
        assert!(px(&round, 40, 7, 17)[3] < 20, "at most a trace");
    }

    #[test]
    fn ed31_joins_miter_bevel_round_differ_at_the_outer_corner() {
        let at = |join: &str| {
            paint_placed(
                &lines(
                    vec![
                        line((10.0, 30.0), (10.0, 10.0)),
                        line((10.0, 10.0), (30.0, 10.0)),
                    ],
                    stroke_with(6.0, StrokeAlign::Center, "butt", join, &[]),
                ),
                40,
                0.0,
                1.0,
            )
        };
        assert_eq!(px(&at("miter"), 40, 7, 7), RED);
        assert_eq!(px(&at("bevel"), 40, 7, 7), EMPTY);
        assert!(px(&at("round"), 40, 7, 7)[3] < 20, "at most a trace");
        assert_eq!(
            px(&at("round"), 40, 8, 8),
            RED,
            "round join covers inside the disc"
        );
    }

    #[test]
    fn ed31_dash_pattern_breaks_the_line() {
        let dashed = paint_placed(
            &lines(
                vec![line((0.0, 20.0), (40.0, 20.0))],
                stroke_with(2.0, StrokeAlign::Center, "butt", "miter", &[4.0, 4.0]),
            ),
            40,
            0.0,
            1.0,
        );
        assert_eq!(px(&dashed, 40, 2, 20), RED);
        assert_eq!(px(&dashed, 40, 6, 20), EMPTY);
        assert_eq!(px(&dashed, 40, 10, 20), RED);
        // An unusable pattern (all zero, negative) leaves the line solid.
        for bad in [vec![0.0, 0.0], vec![-1.0, 2.0]] {
            let solid = paint_placed(
                &lines(
                    vec![line((0.0, 20.0), (40.0, 20.0))],
                    stroke_with(2.0, StrokeAlign::Center, "butt", "miter", &bad),
                ),
                40,
                0.0,
                1.0,
            );
            assert_eq!(px(&solid, 40, 6, 20), RED, "pattern {bad:?} ignored");
        }
    }

    fn loop_curve(end: (f32, f32)) -> NodeSurface {
        NodeSurface {
            curves: Some(vec![CubicCurve {
                id: "c".into(),
                p0: v(20.0, 5.0),
                c1: v(40.0, 5.0),
                c2: v(40.0, 35.0),
                p1: v(end.0, end.1),
            }]),
            fills: Some(vec![FillLayer {
                id: "f".into(),
                visible: true,
                opacity: 1.0,
                blend: "normal".into(),
                paint: FillPaint::Solid {
                    color: Rgba {
                        r: 0,
                        g: 200,
                        b: 0,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                },
            }]),
            ..Default::default()
        }
    }

    #[test]
    fn ed31_closed_curve_is_filled_and_open_curve_is_not() {
        let closed = paint_placed(&loop_curve((20.0, 5.0)), 40, 0.0, 1.0);
        assert_eq!(px(&closed, 40, 30, 13), [0, 200, 0, 255]);
        let open = paint_placed(&loop_curve((20.0, 12.0)), 40, 0.0, 1.0);
        assert_eq!(px(&open, 40, 30, 13), EMPTY, "open curve has no fill");
        let mut flagged = loop_curve((20.0, 5.0));
        flagged.path_open = Some(true);
        assert_eq!(px(&paint_placed(&flagged, 40, 0.0, 1.0), 40, 30, 13), EMPTY);
    }

    #[test]
    fn ed31_hidden_stroke_changes_nothing_whatever_its_style() {
        let mut hidden = square(StrokeAlign::Outer, None);
        hidden.strokes = Some(vec![StrokeLayer {
            visible: false,
            ..stroke_with(8.0, StrokeAlign::Outer, "round", "round", &[2.0, 2.0])
        }]);
        let mut none = square(StrokeAlign::Outer, None);
        none.strokes = None;
        assert_eq!(
            paint_placed(&hidden, 40, 0.0, 1.0),
            paint_placed(&none, 40, 0.0, 1.0)
        );
    }
    fn hit_placement(rotation: f32) -> Placement {
        Placement {
            rect: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation,
            },
            transform: Transform::identity(),
        }
    }

    fn hit_item(surface: NodeSurface, rotation: f32) -> crate::DisplayItem {
        crate::DisplayItem::Surface {
            id: lh_core::Id::parse("p").unwrap(),
            rect: hit_placement(rotation).rect,
            paint: Paint::None,
            kind: lh_core::NodeKind::Rect,
            surface,
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: None,
        }
    }

    fn hit(item: &crate::DisplayItem, x: f32, y: f32) -> bool {
        crate::hit_test(std::slice::from_ref(item), x, y).is_some()
    }

    #[test]
    fn ed31_rotated_closed_path_misses_inside_the_box_but_outside_the_path() {
        // Triangle (5,5) (35,5) (20,35) turned 90 deg: (35,5) (35,35) (5,20).
        let item = hit_item(network(false), 90.0);
        assert!(!hit(&item, 6.0, 6.0), "box corner is empty now");
        assert!(hit(&item, 30.0, 20.0), "inside the rotated fill");
        // The unrotated triangle covered (6,6).
        let shape = hit_shape(&network(false), &Paint::None, &hit_placement(0.0)).unwrap();
        assert!(shape.contains(6.0, 6.0));
        let turned = hit_shape(&network(false), &Paint::None, &hit_placement(90.0)).unwrap();
        assert!(!turned.contains(6.0, 6.0));
    }

    #[test]
    fn ed31_rotated_open_path_hits_only_within_the_stroke() {
        let line_surface = lines(
            vec![line((5.0, 20.0), (35.0, 20.0))],
            stroke_with(4.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        let item = hit_item(line_surface, 90.0);
        // Horizontal line y = 20 became the vertical line x = 20.
        assert!(hit(&item, 20.0, 10.0), "on the rotated path");
        assert!(hit(&item, 21.5, 10.0), "within half the stroke width");
        assert!(!hit(&item, 24.0, 10.0), "beyond the stroke width");
        assert!(!hit(&item, 10.0, 20.0), "old unrotated position is a miss");
        assert!(!hit(&item, 20.0, 38.0), "past the end of the path");
    }

    #[test]
    fn ed31_unrotated_path_node_hits_by_its_path_not_its_box() {
        let item = hit_item(network(false), 0.0);
        assert!(hit(&item, 20.0, 15.0), "inside the filled triangle");
        assert!(hit(&item, 20.0, 5.0), "on the top edge stroke");
        assert!(!hit(&item, 2.0, 38.0), "box corner outside the triangle");
        assert!(!hit(&item, 36.0, 34.0), "box interior outside the triangle");
    }

    /// The picture shows the box of a styled layer, so a click on it finds the layer, turned or not.
    #[test]
    fn a_styled_box_is_hit_where_it_is_drawn() {
        let surface = NodeSurface {
            strokes: Some(vec![red_stroke(true)]),
            ..Default::default()
        };
        let upright = hit_item(surface.clone(), 0.0);
        let turned = hit_item(surface, 45.0);
        assert!(hit(&upright, 20.0, 20.0) && hit(&upright, 0.5, 0.5));
        assert!(hit(&turned, 20.0, 20.0));
        assert!(!hit(&turned, 0.5, 0.5), "the corner turned away");
        assert!(
            hit(&turned, 20.0, -5.0),
            "a corner is above the old box now"
        );
        assert!(!hit(&upright, 20.0, -5.0));
    }

    #[test]
    fn ed31_hit_shape_follows_the_item_matrix() {
        let placement = Placement {
            transform: Transform::scale(2.0, 2.0),
            ..hit_placement(0.0)
        };
        let shape = hit_shape(&network(false), &Paint::None, &placement).unwrap();
        assert!(shape.contains(40.0, 30.0), "scaled interior (20,15)*2");
        assert!(!shape.contains(4.0, 76.0), "scaled outside");
    }

    #[test]
    fn ed31_hit_shape_needs_path_geometry() {
        assert!(hit_shape(&NodeSurface::default(), &Paint::None, &hit_placement(30.0)).is_none());
    }

    fn without_fill(mut surface: NodeSurface) -> NodeSurface {
        surface.fills = None;
        surface
    }

    #[test]
    fn ed31_closed_region_without_a_visible_fill_hits_only_on_its_stroke() {
        let none = without_fill(network(false));
        let item = hit_item(none.clone(), 0.0);
        assert!(!hit(&item, 20.0, 15.0), "interior of an unfilled region");
        assert!(hit(&item, 20.0, 5.0), "its stroke still hits");
        // A hidden fill layer and a fully transparent one are not visible either.
        for (visible, opacity, alpha) in [(false, 1.0, 255), (true, 0.0, 255), (true, 1.0, 0)] {
            let mut surface = network(false);
            let fill = &mut surface.fills.as_mut().unwrap()[0];
            fill.visible = visible;
            fill.opacity = opacity;
            fill.paint = FillPaint::Solid {
                color: Rgba {
                    r: 0,
                    g: 200,
                    b: 0,
                    a: alpha,
                },
                color_token: None,
                color_opacity: None,
            };
            assert!(!hit(&hit_item(surface, 0.0), 20.0, 15.0));
        }
        // The node paint alone counts as a visible fill.
        let shape = hit_shape(
            &none,
            &Paint::Solid {
                r: 1,
                g: 2,
                b: 3,
                a: 255,
            },
            &hit_placement(0.0),
        )
        .unwrap();
        assert!(shape.contains(20.0, 15.0));
        // The filled original still hits inside.
        assert!(hit(&hit_item(network(false), 0.0), 20.0, 15.0));
    }

    #[test]
    fn ed31_open_path_without_fill_does_not_hit_in_its_interior() {
        // Open loop: its end stops short of its start, so there is no region.
        let mut surface = loop_curve((20.0, 12.0));
        surface.strokes = Some(vec![red_stroke(true)]);
        for fills in [None, surface.fills.clone()] {
            let mut surface = surface.clone();
            surface.fills = fills;
            let shape = hit_shape(&surface, &Paint::None, &hit_placement(0.0)).unwrap();
            assert!(shape.regions.is_empty(), "an open curve has no region");
            assert!(!shape.contains(28.0, 22.0), "interior of the open loop");
            assert!(
                shape.contains(20.0, 5.0),
                "start of the curve is on the stroke"
            );
        }
    }

    fn line_item(cap: &str, dash: &[f32]) -> crate::DisplayItem {
        hit_item(
            lines(
                vec![line((5.0, 20.0), (35.0, 20.0))],
                stroke_with(4.0, StrokeAlign::Center, cap, "miter", dash),
            ),
            0.0,
        )
    }

    #[test]
    fn ed31_stroke_hit_respects_caps() {
        let butt = line_item("butt", &[]);
        assert!(hit(&butt, 5.5, 20.0));
        assert!(!hit(&butt, 4.5, 20.0), "butt ends at the endpoint");
        assert!(!hit(&butt, 36.5, 20.0));
        let square = line_item("square", &[]);
        assert!(hit(&square, 3.5, 20.0), "square extends half the width");
        assert!(hit(&square, 3.2, 18.2), "square corner");
        assert!(hit(&square, 36.5, 21.5));
        assert!(!hit(&square, 2.5, 20.0));
        let round = line_item("round", &[]);
        assert!(hit(&round, 3.5, 20.0), "round extends half the width");
        assert!(!hit(&round, 3.2, 18.2), "round corner is cut off");
        assert!(!hit(&round, 2.5, 20.0));
        assert!(!hit(&round, 20.0, 23.0), "beyond the width");
    }

    #[test]
    fn ed31_dashes_stay_solid_for_hit() {
        let dashed = line_item("butt", &[2.0, 6.0]);
        // x = 9 is inside a dash gap of the paint, but the hit line is solid.
        assert!(hit(&dashed, 9.0, 20.0));
        assert_eq!(
            hit_shape_of(&dashed),
            hit_shape_of(&line_item("butt", &[])),
            "dash pattern does not change the hit shape"
        );
    }

    fn hit_shape_of(item: &crate::DisplayItem) -> HitShape {
        let crate::DisplayItem::Surface { surface, paint, .. } = item else {
            panic!("surface item");
        };
        hit_shape(surface, paint, &hit_placement(0.0)).unwrap()
    }

    #[test]
    fn ed31_hit_polygons_are_stroke_outlines_in_canvas_space() {
        let shape = hit_shape_of(&line_item("butt", &[]));
        assert!(!shape.polys.is_empty());
        assert!(shape.discs.is_empty());
        let (min_y, max_y) = shape
            .polys
            .iter()
            .flatten()
            .fold((f32::MAX, f32::MIN), |(lo, hi), p| {
                (lo.min(p.1), hi.max(p.1))
            });
        assert_eq!((min_y, max_y), (18.0, 22.0));
    }

    fn fill_only(mut surface: NodeSurface) -> NodeSurface {
        surface.strokes = None;
        surface
    }

    fn shadow(kind: &str, visible: bool, spread: f32, (dx, dy): (f32, f32)) -> ShadowEffect {
        ShadowEffect {
            behind: None,
            id: "sh".into(),
            visible,
            kind: kind.into(),
            blur: 0.0,
            spread,
            offset_x: dx,
            offset_y: dy,
            color: Rgba {
                r: 0,
                g: 0,
                b: 0,
                a: 255,
            },
            color_token: None,
            color_opacity: None,
        }
    }

    const BLUE: [u8; 4] = [0, 0, 255, 255];

    #[test]
    fn ed31_fill_edges_are_anti_aliased_by_coverage() {
        // Left edge at x = 10.5: pixel 10 is half covered (8 of 16 samples).
        let surface = fill_only(square_box(
            (10.5, 10.0, 30.0, 30.0),
            StrokeAlign::Center,
            None,
        ));
        let buf = paint_placed(&surface, 40, 0.0, 1.0);
        assert_eq!(px(&buf, 40, 9, 20), EMPTY);
        assert_eq!(px(&buf, 40, 10, 20), [0, 0, 255, 128], "half coverage");
        assert_eq!(px(&buf, 40, 11, 20), BLUE, "interior stays opaque");
        // Edges on whole pixels stay hard.
        let hard = paint_placed(&fill_only(square(StrokeAlign::Center, None)), 40, 0.0, 1.0);
        assert_eq!(px(&hard, 40, 9, 20), EMPTY);
        assert_eq!(px(&hard, 40, 10, 20), BLUE);
        assert_eq!(px(&hard, 40, 29, 20), BLUE);
        assert_eq!(px(&hard, 40, 30, 20), EMPTY);
    }

    #[test]
    fn ed31_stroke_edges_are_anti_aliased_and_deterministic() {
        // A 1 px line centered on y = 20 covers half of rows 19 and 20.
        let surface = lines(
            vec![line((5.0, 20.0), (35.0, 20.0))],
            stroke_with(1.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        let buf = paint_placed(&surface, 40, 0.0, 1.0);
        assert_eq!(px(&buf, 40, 20, 19), [255, 0, 0, 128]);
        assert_eq!(px(&buf, 40, 20, 20), [255, 0, 0, 128]);
        assert_eq!(px(&buf, 40, 20, 18), EMPTY);
        assert_eq!(px(&buf, 40, 20, 21), EMPTY);
        // A whole-pixel line stays opaque.
        let solid = lines(
            vec![line((5.0, 20.5), (35.0, 20.5))],
            stroke_with(1.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        assert_eq!(px(&paint_placed(&solid, 40, 0.0, 1.0), 40, 20, 20), RED);
        // A diagonal has partial pixels and renders the same every time.
        let diagonal = lines(
            vec![line((5.0, 5.0), (35.0, 30.0))],
            stroke_with(2.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        let first = paint_placed(&diagonal, 40, 0.0, 1.0);
        assert_eq!(first, paint_placed(&diagonal, 40, 0.0, 1.0));
        let partial = first.chunks(4).filter(|p| p[3] > 0 && p[3] < 255).count();
        assert!(partial > 10, "diagonal edge has {partial} partial pixels");
    }

    #[test]
    fn ed31_drop_shadow_follows_the_filled_path() {
        let mut surface = fill_only(square(StrokeAlign::Center, None));
        surface.shadows = Some(vec![shadow("outer", true, 0.0, (6.0, 6.0))]);
        let buf = paint_placed(&surface, 48, 0.0, 1.0);
        assert_eq!(
            px(&buf, 48, 33, 33),
            [0, 0, 0, 255],
            "shadow past the corner"
        );
        assert_eq!(px(&buf, 48, 20, 20), BLUE, "own fill is not shadowed");
        assert_eq!(px(&buf, 48, 28, 28), BLUE, "overlap shows the fill");
        assert_eq!(px(&buf, 48, 8, 8), EMPTY);
        assert_eq!(px(&buf, 48, 37, 20), EMPTY, "outside the offset silhouette");
        // Spread grows the silhouette; no spread leaves (37,32) empty.
        assert_eq!(px(&buf, 48, 37, 32), EMPTY);
        surface.shadows = Some(vec![shadow("outer", true, 2.0, (6.0, 6.0))]);
        let grown = paint_placed(&surface, 48, 0.0, 1.0);
        assert_eq!(px(&grown, 48, 37, 32), [0, 0, 0, 255]);
        // Same input, same bytes.
        assert_eq!(grown, paint_placed(&surface, 48, 0.0, 1.0));
    }

    #[test]
    fn ed31_drop_shadow_of_a_stroke_only_path_and_negatives() {
        let mut surface = lines(
            vec![line((5.0, 20.0), (35.0, 20.0))],
            stroke_with(4.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        let plain = paint_placed(&surface, 40, 0.0, 1.0);
        surface.shadows = Some(vec![shadow("outer", true, 0.0, (0.0, 6.0))]);
        let shadowed = paint_placed(&surface, 40, 0.0, 1.0);
        assert_eq!(px(&shadowed, 40, 20, 26), [0, 0, 0, 255], "line shadow");
        assert_eq!(px(&shadowed, 40, 20, 20), RED, "line stays on top");
        assert_eq!(px(&shadowed, 40, 20, 15), EMPTY);
        // Hidden shadows and clear shadows change nothing.
        for hidden in [
            shadow("outer", false, 0.0, (0.0, 6.0)),
            shadow("inner", false, 0.0, (0.0, 6.0)),
            ShadowEffect {
                color: Rgba {
                    a: 0,
                    ..shadow("outer", true, 0.0, (0.0, 6.0)).color
                },
                ..shadow("outer", true, 0.0, (0.0, 6.0))
            },
        ] {
            surface.shadows = Some(vec![hidden]);
            assert_eq!(paint_placed(&surface, 40, 0.0, 1.0), plain);
        }
    }

    #[test]
    fn ed31_drop_shadow_moves_by_canvas_axes_under_rotation() {
        let mut surface = lines(
            vec![line((5.0, 20.0), (35.0, 20.0))],
            stroke_with(4.0, StrokeAlign::Center, "butt", "miter", &[]),
        );
        surface.shadows = Some(vec![shadow("outer", true, 0.0, (0.0, 8.0))]);
        // 90 deg: the line is vertical at x = 20, canvas y 5..35. The shadow
        // offset stays +8 in canvas y, not rotated with the node.
        let buf = paint_placed(&surface, 48, 90.0, 1.0);
        assert_eq!(px(&buf, 48, 20, 36), [0, 0, 0, 255]);
        assert_eq!(px(&buf, 48, 28, 20), EMPTY);
    }

    /// A box of 20 at 10,10 in the middle of a picture of 80, enlarged by `scale`, with one shadow.
    fn boxed(surface: &NodeSurface, scale: f32, size: u32) -> Vec<u8> {
        let mut buf = vec![0_u8; (size * size * 4) as usize];
        let blue = Paint::Solid {
            r: 0,
            g: 0,
            b: 255,
            a: 255,
        };
        let look = NodeSurface {
            shadows: surface.shadows.iter().flatten().next().map(|one| {
                vec![ShadowEffect {
                    blur: one.blur * scale,
                    spread: one.spread * scale,
                    offset_x: one.offset_x * scale,
                    offset_y: one.offset_y * scale,
                    ..one.clone()
                }]
            }),
            ..NodeSurface::default()
        };
        crate::surface_paint::paint_into(
            &mut buf,
            size,
            size,
            10.0 * scale,
            10.0 * scale,
            20.0 * scale,
            20.0 * scale,
            lh_core::NodeKind::Rect,
            &blue,
            &look,
            None,
        );
        buf
    }

    fn furthest(a: &[u8], b: &[u8]) -> u8 {
        a.iter()
            .zip(b)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0)
    }

    /// A shadow of a square path is the shadow of a box of that size, soft, moved, spread, inside
    /// and enlarged. A great blur is worked out on a coarser grid and still is the same.
    #[test]
    fn shadows_of_a_square_path_are_those_of_a_box() {
        for (kind, blur, spread, offset, scale) in [
            ("outer", 6.0, 0.0, (3.0, 4.0), 1.0),
            ("outer", 6.0, -2.0, (0.0, 5.0), 2.0),
            ("outer", 0.0, -3.0, (0.0, 8.0), 1.0),
            ("outer", 24.0, 0.0, (2.0, 2.0), 3.0),
            ("inner", 0.0, 0.0, (3.0, 3.0), 1.0),
            ("inner", 6.0, 0.0, (2.0, 3.0), 1.0),
            ("inner", 6.0, 3.0, (0.0, 0.0), 2.0),
            ("inner", 20.0, 1.0, (-4.0, 2.0), 3.0),
        ] {
            let mut surface = fill_only(square(StrokeAlign::Center, None));
            surface.shadows = Some(vec![ShadowEffect {
                blur,
                ..shadow(kind, true, spread, offset)
            }]);
            let size = (44.0 * scale) as u32;
            let (path, card) = (
                paint_placed(&surface, size, 0.0, scale),
                boxed(&surface, scale, size),
            );
            let plain = paint_placed(
                &fill_only(square(StrokeAlign::Center, None)),
                size,
                0.0,
                scale,
            );
            let apart = furthest(&path, &card);
            assert!(
                apart <= 8,
                "{kind} {blur} {spread} {offset:?} {scale}: {apart} apart"
            );
            assert!(furthest(&path, &plain) > 60, "{kind} {blur}: no shadow");
        }
    }

    #[test]
    fn a_soft_shadow_fades_and_one_cut_by_the_picture_is_the_same_there() {
        let mut surface = fill_only(square(StrokeAlign::Center, None));
        surface.shadows = Some(vec![ShadowEffect {
            blur: 12.0,
            ..shadow("outer", true, 0.0, (0.0, 0.0))
        }]);
        let whole = paint_placed(&surface, 60, 0.0, 1.0);
        let alphas: Vec<u8> = (30..42).map(|x| px(&whole, 60, x, 20)[3]).collect();
        assert!(
            alphas.windows(2).all(|pair| pair[0] >= pair[1]),
            "{alphas:?}"
        );
        assert!(
            alphas[0] > 90 && alphas[0] < 140 && alphas[11] <= 6,
            "{alphas:?}"
        );
        // A smaller picture that cuts through the shadow shows the same part of it.
        let part = paint_placed(&surface, 32, 0.0, 1.0);
        for y in 0..32 {
            for x in 0..32 {
                assert!(furthest(&px(&part, 32, x, y), &px(&whole, 60, x, y)) <= 1);
            }
        }
    }

    #[test]
    fn an_inner_shadow_lies_on_fill_and_strokes_and_keeps_what_is_see_through() {
        // A line of 4 px without a fill, half see-through: the shadow comes in from above.
        let mut stroke = stroke_with(8.0, StrokeAlign::Center, "butt", "miter", &[]);
        stroke.color.a = 128;
        let mut surface = lines(vec![line((5.0, 20.0), (35.0, 20.0))], stroke);
        let plain = paint_placed(&surface, 40, 0.0, 1.0);
        surface.shadows = Some(vec![shadow("inner", true, 0.0, (0.0, 3.0))]);
        let shaded = paint_placed(&surface, 40, 0.0, 1.0);
        assert_eq!(px(&shaded, 40, 20, 17), [0, 0, 0, 128]);
        assert_eq!(px(&shaded, 40, 20, 21), [255, 0, 0, 128]);
        for (a, b) in shaded.chunks(4).zip(plain.chunks(4)) {
            assert_eq!(a[3], b[3], "an inner shadow adds no ink");
        }
        // With a fill and an outer line the shadow begins at the outer edge of the line.
        let mut both = square(StrokeAlign::Outer, None);
        both.strokes = Some(vec![stroke_with(
            4.0,
            StrokeAlign::Outer,
            "butt",
            "miter",
            &[],
        )]);
        both.shadows = Some(vec![shadow("inner", true, 2.0, (0.0, 0.0))]);
        let rimmed = paint_placed(&both, 40, 0.0, 1.0);
        assert_eq!(px(&rimmed, 40, 20, 7), [0, 0, 0, 255]);
        assert_eq!(px(&rimmed, 40, 20, 8), RED, "narrowed by 2 of the 4 px");
        assert_eq!(px(&rimmed, 40, 20, 20), BLUE);
    }

    /// A shape with a line around it gives way at its outer edge, without a gap between the two.
    #[test]
    fn a_narrower_shadow_has_no_gap_between_fill_and_stroke_or_between_regions() {
        let column = |surface: &NodeSurface| -> Vec<u8> {
            let buf = paint_placed(surface, 60, 0.0, 1.0);
            (32..60).map(|y| px(&buf, 60, 20, y)[3]).collect()
        };
        for (align, spread, ends) in [
            (StrokeAlign::Center, -1.0, 51),
            (StrokeAlign::Center, -3.0, 49),
            (StrokeAlign::Outer, -3.0, 51),
            (StrokeAlign::Outer, -5.0, 49),
            (StrokeAlign::Inner, -2.0, 48),
        ] {
            for dash in [&[][..], &[200.0, 1.0][..]] {
                let mut surface = square(align, None);
                surface.strokes = Some(vec![stroke_with(4.0, align, "butt", "miter", dash)]);
                surface.shadows = Some(vec![shadow("outer", true, spread, (0.0, 20.0))]);
                let seen = column(&surface);
                let from = 34 - 32;
                let to = ends - 32;
                assert!(
                    seen[from..to].iter().all(|a| *a == 255) && seen[to] == 0,
                    "{align:?} {spread} {dash:?}: {seen:?}"
                );
            }
        }
        // Two halves of a square, joined along a diagonal.
        let mut halves = fill_only(square(StrokeAlign::Center, None));
        let network = halves.network.as_mut().expect("a network");
        network.edges.push(VectorEdge {
            id: "e5".into(),
            a: "a".into(),
            b: "c".into(),
        });
        let region = network.regions[0].clone();
        network.regions = [["e1", "e2", "e5"], ["e3", "e4", "e5"]]
            .iter()
            .map(|ids| VectorRegion {
                edge_ids: ids.iter().map(|id| (*id).to_string()).collect(),
                ..region.clone()
            })
            .collect();
        halves.shadows = Some(vec![shadow("inner", true, 2.0, (0.0, 0.0))]);
        let buf = paint_placed(&halves, 40, 0.0, 1.0);
        for at in 13..27 {
            assert_eq!(px(&buf, 40, at, at), BLUE, "no line at {at}");
        }
        assert_eq!(px(&buf, 40, 20, 11), [0, 0, 0, 255]);
    }

    /// `icons.1`: a square on a grid of 10, and one inside it that runs the other way.
    fn drawing(line_width: Option<f64>, hole: bool) -> NodeSurface {
        let square = |from: f32, to: f32, back: bool| {
            let mut corners = [(from, from), (to, from), (to, to), (from, to), (from, from)];
            if back {
                corners.reverse();
            }
            corners
                .windows(2)
                .map(|pair| line(pair[0], pair[1]))
                .collect::<Vec<_>>()
        };
        let mut curves = square(1.0, 9.0, false);
        if hole {
            curves.extend(square(3.0, 7.0, true));
        }
        let grid = lh_core::icons::drawing_box_value(&lh_core::icons::DrawingBox {
            width: 10.0,
            height: 10.0,
            line_width,
            line_fixed: false,
        });
        NodeSurface {
            curves: Some(curves),
            drawing_box: Some(grid),
            fill_rule: line_width.is_none().then(|| "nonzero".into()),
            ..NodeSurface::default()
        }
    }

    fn drawn(surface: &NodeSurface, w: f32, h: f32) -> Vec<u8> {
        let mut buf = vec![0_u8; 80 * 40 * 4];
        let paint = Paint::Solid {
            r: 200,
            g: 0,
            b: 0,
            a: 255,
        };
        paint_path(&mut buf, 80, 40, 0.0, 0.0, w, h, &paint, surface, None);
        buf
    }

    #[test]
    fn a_drawing_is_fitted_to_its_box_and_an_inner_outline_cuts_a_hole() {
        // 40 px high and 80 wide: 4 px for a grid unit, the drawing in the middle.
        let buf = drawn(&drawing(None, true), 80.0, 40.0);
        let ink = |x, y| px(&buf, 80, x, y)[3];
        assert_eq!(ink(26, 20), 255, "between the two outlines");
        assert_eq!(ink(40, 20), 0, "in the hole");
        assert_eq!(ink(22, 20), 0, "left of the drawing");
        assert_eq!(ink(58, 20), 0, "right of the drawing");
    }

    #[test]
    fn a_line_drawing_is_stroked_in_the_color_of_the_layer_and_not_filled() {
        // A line 1 grid unit wide is 4 px in a box of 40.
        let buf = drawn(&drawing(Some(1.0), false), 40.0, 40.0);
        assert_eq!(px(&buf, 80, 4, 20), [200, 0, 0, 255]);
        assert_eq!(px(&buf, 80, 2, 20)[3], 255, "half the width outside");
        assert_eq!(px(&buf, 80, 8, 20)[3], 0, "inside the square");
        assert_eq!(px(&buf, 80, 20, 20)[3], 0, "the middle is not filled");
    }

    #[test]
    fn an_icon_is_not_picked_by_its_lines() {
        let paint = Paint::None;
        assert!(hit_shape(&drawing(Some(1.0), false), &paint, &hit_placement(0.0)).is_none());
    }

    #[test]
    fn the_ink_of_a_path_written_for_another_size_is_still_written_for_it() {
        // A background blur takes its shape from this (`paint.path-box.1`).
        let surface = NodeSurface {
            curves: drawing(Some(1.0), false).curves,
            path_box: Some(serde_json::json!({ "width": 40, "height": 40 })),
            computed_outline: true,
            ..NodeSurface::default()
        };
        let (_, look) = whole_ink(&surface);
        assert_eq!(look.path_box, surface.path_box);
        assert!(look.computed_outline, "the sides of a shape stay lines");
    }
}
