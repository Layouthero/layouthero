//! V5-F07 `shapes.1`: polygons, stars, arcs and stroke heads. The outline of a shape is computed
//! from the layer box and a few values, and then drawn, hit and exported as any path. Mirrors
//! `packages/core/src/shapes.ts`; `shape-geometry-cases.json` holds both to the same numbers.

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use crate::surface::{
    CubicCurve, NodeSurface, StrokeAlign, StrokeLayer, Vec2, VectorEdge, VectorNetwork,
};
use crate::{Component, Node, NodeKind};

/// Required feature of the `shape` record and of stroke heads.
pub const SHAPES_FEATURE: &str = "shapes.1";

/// The words `start_head` and `end_head` take.
pub const STROKE_HEADS: [&str; 5] = ["arrow", "triangle", "circle", "diamond", "bar"];

const MIN_CORNERS: f64 = 3.0;
const MAX_CORNERS: f64 = 60.0;
const MAX_RADIUS: f64 = 10_000.0;
const MIN_RATIO: f64 = 0.01;
const MAX_INNER: f64 = 0.99;

/// Curve ends closer than this are one point, as in the engine.
const JOIN_EPSILON: f64 = 1e-3;
/// Chords a curve is measured with.
const LENGTH_STEPS: u16 = 256;
const CIRCLE_RADIUS: f64 = 1.75;

/// What is wrong with a shape record by itself.
#[must_use]
pub fn shape_record_error(shape: &Value) -> Option<String> {
    let Some(map) = shape.as_object() else {
        return Some("shape must be an object".to_string());
    };
    let fields: &[&str] = match map.get("kind").and_then(Value::as_str) {
        Some("polygon") => &["kind", "sides", "radius"],
        Some("star") => &["kind", "points", "ratio", "radius"],
        Some("arc") => &["kind", "start", "sweep", "inner"],
        _ => return Some("shape.kind must be polygon, star or arc".to_string()),
    };
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    if let Some(key) = keys.iter().find(|key| !fields.contains(&key.as_str())) {
        return Some(format!("shape has an unknown field \"{key}\""));
    }
    record_values_error(map).map(str::to_string)
}

fn record_values_error(map: &Map<String, Value>) -> Option<&'static str> {
    let number = |key: &str| map.get(key).and_then(Value::as_f64);
    let within =
        |key: &str, low: f64, high: f64| number(key).is_some_and(|v| v >= low && v <= high);
    let corners = |key: &str| {
        within(key, MIN_CORNERS, MAX_CORNERS) && number(key).unwrap_or(0.5).fract() == 0.0
    };
    let kind = map.get("kind").and_then(Value::as_str);
    if kind == Some("arc") {
        if !within("start", -360.0, 360.0) {
            return Some("shape.start must be from -360 to 360");
        }
        if !number("sweep").is_some_and(|v| v > 0.0 && v <= 360.0) {
            return Some("shape.sweep must be above 0 and at most 360");
        }
        if !within("inner", 0.0, MAX_INNER) {
            return Some("shape.inner must be from 0 to 0.99");
        }
        return None;
    }
    if kind == Some("polygon") && !corners("sides") {
        return Some("shape.sides must be a whole number from 3 to 60");
    }
    if kind == Some("star") {
        if !corners("points") {
            return Some("shape.points must be a whole number from 3 to 60");
        }
        if !within("ratio", MIN_RATIO, 1.0) {
            return Some("shape.ratio must be from 0.01 to 1");
        }
    }
    if map.contains_key("radius") && !within("radius", 0.0, MAX_RADIUS) {
        return Some("shape.radius must be from 0 to 10000");
    }
    None
}

/// What is wrong with the `shape` of a layer of this kind with this surface.
#[must_use]
pub fn shape_error(
    shape: Option<&Value>,
    kind: NodeKind,
    surface: Option<&NodeSurface>,
) -> Option<String> {
    let shape = shape.filter(|value| !value.is_null())?;
    if let Some(error) = shape_record_error(shape) {
        return Some(error);
    }
    let name = shape
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if name == "arc" && kind != NodeKind::Ellipse {
        return Some("shape of kind arc is only for an ellipse layer".to_string());
    }
    if name != "arc" && kind != NodeKind::Rect {
        return Some(format!("shape of kind {name} is only for a rect layer"));
    }
    let drawn = surface.is_some_and(|surface| {
        surface
            .curves
            .as_ref()
            .is_some_and(|curves| !curves.is_empty())
            || surface.network.is_some()
    });
    drawn.then(|| "shape cannot be used with curves or a network".to_string())
}

/// The record as it is stored: a default is not written, and an arc that is the whole ellipse is
/// no shape.
#[must_use]
pub fn normalized_shape(shape: Option<Value>) -> Option<Value> {
    let mut shape = shape.filter(|value| !value.is_null())?;
    let Some(map) = shape.as_object_mut() else {
        return Some(shape);
    };
    let is = |map: &Map<String, Value>, key: &str, wanted: f64| {
        map.get(key).and_then(Value::as_f64) == Some(wanted)
    };
    if map.get("kind").and_then(Value::as_str) == Some("arc") {
        if is(map, "sweep", 360.0) && is(map, "inner", 0.0) {
            return None;
        }
    } else if is(map, "radius", 0.0) {
        map.remove("radius");
    }
    Some(shape)
}

// ---------------------------------------------------------------- numbers

/// A point while it is computed; the document holds `f32`.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Point {
    x: f64,
    y: f64,
}

/// Three places after the point; never -0. Halves go up, as `Math.round` does.
fn round3(value: f64) -> f64 {
    let rounded = (value * 1000.0 + 0.5).floor() / 1000.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

fn point(x: f64, y: f64) -> Point {
    Point {
        x: round3(x),
        y: round3(y),
    }
}

fn distance(a: Point, b: Point) -> f64 {
    (b.x - a.x).hypot(b.y - a.y)
}

fn near(a: Point, b: Point) -> bool {
    (a.x - b.x).abs() <= JOIN_EPSILON && (a.y - b.y).abs() <= JOIN_EPSILON
}

fn unit(from: Point, to: Point) -> Option<Point> {
    let length = distance(from, to);
    (length > JOIN_EPSILON).then(|| Point {
        x: (to.x - from.x) / length,
        y: (to.y - from.y) / length,
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Segment {
    p0: Point,
    c1: Point,
    c2: Point,
    p1: Point,
}

impl Segment {
    fn of(curve: &CubicCurve) -> Self {
        let read = |p: Vec2| Point {
            x: f64::from(p.x),
            y: f64::from(p.y),
        };
        Self {
            p0: read(curve.p0),
            c1: read(curve.c1),
            c2: read(curve.c2),
            p1: read(curve.p1),
        }
    }

    #[allow(clippy::cast_possible_truncation)]
    fn curve(self, id: String) -> CubicCurve {
        let write = |p: Point| Vec2 {
            x: p.x as f32,
            y: p.y as f32,
        };
        CubicCurve {
            id,
            p0: write(self.p0),
            c1: write(self.c1),
            c2: write(self.c2),
            p1: write(self.p1),
        }
    }

    fn reversed(self) -> Self {
        Self {
            p0: self.p1,
            c1: self.c2,
            c2: self.c1,
            p1: self.p0,
        }
    }
}

/// A straight side, with its handles at the thirds: that is how both painters know it for a line.
fn straight(p0: Point, p1: Point) -> Segment {
    let third = |part: f64| {
        point(
            p0.x + (p1.x - p0.x) * part / 3.0,
            p0.y + (p1.y - p0.y) * part / 3.0,
        )
    };
    Segment {
        p0,
        c1: third(1.0),
        c2: third(2.0),
        p1,
    }
}

// ---------------------------------------------------------------- the outline

/// The arc that rounds one corner, or the vertex itself.
struct Corner {
    from: Point,
    to: Point,
    arc: Option<Segment>,
}

fn corner(before: Point, vertex: Point, after: Point, radius: f64) -> Corner {
    let sharp = Corner {
        from: vertex,
        to: vertex,
        arc: None,
    };
    let (Some(u), Some(v)) = (unit(vertex, before), unit(vertex, after)) else {
        return sharp;
    };
    if radius <= 0.0 {
        return sharp;
    }
    let angle = (u.x * v.x + u.y * v.y).clamp(-1.0, 1.0).acos();
    let half = (angle / 2.0).tan();
    // How far along each side the arc begins; never past the middle of a side.
    let along = (radius / half)
        .min(distance(vertex, before) / 2.0)
        .min(distance(vertex, after) / 2.0);
    if along.is_nan() || along <= JOIN_EPSILON {
        return sharp;
    }
    let from = point(vertex.x + u.x * along, vertex.y + u.y * along);
    let to = point(vertex.x + v.x * along, vertex.y + v.y * along);
    let handle = (4.0 / 3.0) * ((std::f64::consts::PI - angle) / 4.0).tan() * along * half;
    let arc = Segment {
        p0: from,
        c1: point(from.x - u.x * handle, from.y - u.y * handle),
        c2: point(to.x - v.x * handle, to.y - v.y * handle),
        p1: to,
    };
    Corner {
        from,
        to,
        arc: Some(arc),
    }
}

/// A closed outline through `vertices`, every corner rounded by `radius` px.
fn outline_of(vertices: &[Point], radius: f64) -> Vec<Segment> {
    let count = vertices.len();
    let corners: Vec<Corner> = (0..count)
        .map(|i| {
            corner(
                vertices[(i + count - 1) % count],
                vertices[i],
                vertices[(i + 1) % count],
                radius,
            )
        })
        .collect();
    let mut out = Vec::new();
    for (i, this) in corners.iter().enumerate() {
        out.extend(this.arc);
        let next = &corners[(i + 1) % count];
        if distance(this.to, next.from) > JOIN_EPSILON {
            out.push(straight(this.to, next.from));
        }
    }
    out
}

/// The arc of an ellipse from `start` over `sweep` degrees (negative: anticlockwise), a quarter at
/// most per curve.
fn arc_curves(cx: f64, cy: f64, rx: f64, ry: f64, start: f64, sweep: f64) -> Vec<Segment> {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let pieces = ((sweep.abs() / 90.0 - 1e-9).ceil() as u32).max(1);
    let step = sweep.to_radians() / f64::from(pieces);
    let k = (4.0 / 3.0) * (step / 4.0).tan();
    (0..pieces)
        .map(|i| {
            let a = start.to_radians() + step * f64::from(i);
            let b = start.to_radians() + step * f64::from(i + 1);
            let ((sin_a, cos_a), (sin_b, cos_b)) = (a.sin_cos(), b.sin_cos());
            Segment {
                p0: point(cx + rx * cos_a, cy + ry * sin_a),
                c1: point(cx + rx * (cos_a - k * sin_a), cy + ry * (sin_a + k * cos_a)),
                c2: point(cx + rx * (cos_b + k * sin_b), cy + ry * (sin_b - k * cos_b)),
                p1: point(cx + rx * cos_b, cy + ry * sin_b),
            }
        })
        .collect()
}

/// Ends the run where it began, to the last digit.
fn closed(mut run: Vec<Segment>) -> Vec<Segment> {
    if let Some(start) = run.first().map(|segment| segment.p0)
        && let Some(last) = run.last_mut()
    {
        last.p1 = start;
    }
    run
}

fn arc_outline(start: f64, sweep: f64, hole: f64, width: f64, height: f64) -> Vec<Segment> {
    let (cx, cy) = (width / 2.0, height / 2.0);
    let whole = sweep >= 360.0;
    let mut outer = arc_curves(cx, cy, cx, cy, start, sweep);
    let (Some(first), Some(last)) = (outer.first().map(|s| s.p0), outer.last().map(|s| s.p1))
    else {
        return outer;
    };
    if hole <= 0.0 {
        if whole {
            return closed(outer);
        }
        let centre = point(cx, cy);
        outer.insert(0, straight(centre, first));
        outer.push(straight(last, centre));
        return outer;
    }
    // The hole, and the way back of a part of a ring, run the other way round: fills are nonzero.
    let inner = arc_curves(cx, cy, cx * hole, cy * hole, start + sweep, -sweep);
    if whole {
        let mut both = closed(outer);
        both.extend(closed(inner));
        return both;
    }
    let (Some(inner_first), Some(inner_last)) =
        (inner.first().map(|s| s.p0), inner.last().map(|s| s.p1))
    else {
        return outer;
    };
    outer.push(straight(last, inner_first));
    outer.extend(inner);
    outer.push(straight(inner_last, first));
    outer
}

/// The outline of a shape in a box of this size, clockwise, in px of the box, rounded to 0.001.
/// The points of a polygon and a star lie on the ellipse of the box, the first one at the top.
/// A box without an area has none, and so has a record that is not whole.
#[must_use]
pub fn shape_outline(shape: &Value, width: f64, height: f64) -> Vec<CubicCurve> {
    if !(width > 0.0 && height > 0.0) || shape_record_error(shape).is_some() {
        return Vec::new();
    }
    let number = |key: &str| shape.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    let kind = shape.get("kind").and_then(Value::as_str);
    let segments = if kind == Some("arc") {
        arc_outline(
            number("start"),
            number("sweep"),
            number("inner"),
            width,
            height,
        )
    } else {
        let star = kind == Some("star");
        // A checked count: whole and from 3 to 60.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let count = if star {
            number("points") as u32 * 2
        } else {
            number("sides") as u32
        };
        let vertices: Vec<Point> = (0..count)
            .map(|i| {
                let angle = (-90.0 + (360.0 * f64::from(i)) / f64::from(count)).to_radians();
                let reach = if star && i % 2 == 1 {
                    number("ratio")
                } else {
                    1.0
                };
                point(
                    width / 2.0 + (width / 2.0) * reach * angle.cos(),
                    height / 2.0 + (height / 2.0) * reach * angle.sin(),
                )
            })
            .collect();
        outline_of(&vertices, number("radius"))
    };
    segments
        .into_iter()
        .enumerate()
        .map(|(i, segment)| segment.curve(format!("shape-{i}")))
        .collect()
}

/// What a layer with a shape draws: its own surface with the outline as curves. The corners of the
/// box and anything about an open path mean nothing to a shape.
#[must_use]
pub fn shape_surface(
    shape: &Value,
    surface: Option<&NodeSurface>,
    width: f32,
    height: f32,
) -> NodeSurface {
    let mut out = surface.cloned().unwrap_or_default();
    out.corners = None;
    out.network = None;
    out.path_open = None;
    out.path_box = None;
    out.curves = Some(shape_outline(shape, f64::from(width), f64::from(height)));
    out.fill_rule = Some(Value::String("nonzero".to_string()));
    out.computed_outline = true;
    out
}

// ---------------------------------------------------------------- heads

/// A head in units of the stroke width: how far behind the tip and how far beside the line.
fn head_points(head: &str) -> &'static [(f64, f64)] {
    match head {
        "arrow" => &[(0.0, 0.0), (4.0, 2.0), (3.0, 0.0), (4.0, -2.0)],
        "triangle" => &[(0.0, 0.0), (4.0, 2.0), (4.0, -2.0)],
        "diamond" => &[(0.0, 0.0), (2.0, 2.0), (4.0, 0.0), (2.0, -2.0)],
        "bar" => &[(-0.5, 2.0), (0.5, 2.0), (0.5, -2.0), (-0.5, -2.0)],
        _ => &[],
    }
}

/// How much of the line the head takes the place of, in units of the stroke width.
fn head_cut(head: &str) -> f64 {
    match head {
        "arrow" => 2.75,
        "triangle" => 3.0,
        "circle" => CIRCLE_RADIUS,
        "diamond" => 2.0,
        _ => 0.0,
    }
}

/// How far a head stands out from the line it ends, in units of the stroke width.
fn head_reach(head: &str) -> f64 {
    match head {
        "circle" => CIRCLE_RADIUS,
        _ => 2.0,
    }
}

/// One head, in px of the layer box.
#[derive(Debug, Clone, PartialEq)]
pub enum HeadMark {
    Polygon(Vec<Vec2>),
    Circle { center: Vec2, radius: f32 },
}

/// The line and the heads of one stroke.
#[derive(Debug, Clone, PartialEq)]
pub struct HeadedStroke {
    /// The curves the line is stroked along: each open end stops inside its head.
    pub curves: Option<Vec<CubicCurve>>,
    /// The same for a network.
    pub network: Option<VectorNetwork>,
    pub marks: Vec<HeadMark>,
}

/// The head at `tip`, pointing the way of the unit vector `way`.
#[allow(clippy::cast_possible_truncation)]
fn mark(head: &str, tip: Point, way: Point, thickness: f64) -> HeadMark {
    let at = |back: f64, side: f64| {
        let p = point(
            tip.x - way.x * back * thickness - way.y * side * thickness,
            tip.y - way.y * back * thickness + way.x * side * thickness,
        );
        Vec2 {
            x: p.x as f32,
            y: p.y as f32,
        }
    };
    if head == "circle" {
        return HeadMark::Circle {
            center: at(CIRCLE_RADIUS, 0.0),
            radius: round3(CIRCLE_RADIUS * thickness) as f32,
        };
    }
    HeadMark::Polygon(
        head_points(head)
            .iter()
            .map(|(back, side)| at(*back, *side))
            .collect(),
    )
}

/// The way out of the line at `segment.p0`: away from the first of the other points that is not it.
fn way_out(segment: Segment) -> Option<Point> {
    [segment.c1, segment.c2]
        .into_iter()
        .find(|other| !near(*other, segment.p0))
        .and_then(|other| unit(other, segment.p0))
        .or_else(|| unit(segment.p1, segment.p0))
}

fn cubic_point(curve: Segment, t: f64) -> Point {
    let rest = 1.0 - t;
    let share = [
        rest * rest * rest,
        3.0 * rest * rest * t,
        3.0 * rest * t * t,
        t * t * t,
    ];
    let mixed = |of: fn(Point) -> f64| {
        share[0] * of(curve.p0)
            + share[1] * of(curve.c1)
            + share[2] * of(curve.c2)
            + share[3] * of(curve.p1)
    };
    Point {
        x: mixed(|p| p.x),
        y: mixed(|p| p.y),
    }
}

/// The part of `segment` from `t` to its end.
fn after(segment: Segment, t: f64) -> Segment {
    let mix = |a: Point, b: Point| Point {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
    };
    let (p01, p12, p23) = (
        mix(segment.p0, segment.c1),
        mix(segment.c1, segment.c2),
        mix(segment.c2, segment.p1),
    );
    let (before, beyond) = (mix(p01, p12), mix(p12, p23));
    Segment {
        p0: mix(before, beyond),
        c1: beyond,
        c2: p23,
        p1: segment.p1,
    }
}

/// A run without its first `length` px. Each segment keeps the index of its curve.
fn trim_start(run: &[(usize, Segment)], length: f64) -> Vec<(usize, Segment)> {
    let mut left = length;
    for (i, &(index, segment)) in run.iter().enumerate() {
        let mut last = segment.p0;
        let mut sum = 0.0;
        for step in 1..=LENGTH_STEPS {
            let next = cubic_point(segment, f64::from(step) / f64::from(LENGTH_STEPS));
            let chord = distance(last, next);
            if chord > 0.0 && sum + chord >= left {
                let t = (f64::from(step - 1) + (left - sum) / chord) / f64::from(LENGTH_STEPS);
                let rest = after(segment, t);
                let gone = distance(rest.p0, rest.p1) <= JOIN_EPSILON
                    && distance(rest.p0, rest.c1) <= JOIN_EPSILON;
                let kept = (!gone).then_some((index, rest));
                return kept
                    .into_iter()
                    .chain(run[i + 1..].iter().copied())
                    .collect();
            }
            sum += chord;
            last = next;
        }
        left -= sum;
    }
    Vec::new()
}

fn reverse_run(run: &[(usize, Segment)]) -> Vec<(usize, Segment)> {
    run.iter()
        .rev()
        .map(|&(index, segment)| (index, segment.reversed()))
        .collect()
}

fn trim_end(run: &[(usize, Segment)], length: f64) -> Vec<(usize, Segment)> {
    reverse_run(&trim_start(&reverse_run(run), length))
}

/// The runs of the curves, as the painters join them.
fn runs_of(curves: &[CubicCurve]) -> Vec<Vec<(usize, Segment)>> {
    let mut runs: Vec<Vec<(usize, Segment)>> = Vec::new();
    for (index, curve) in curves.iter().enumerate() {
        let segment = Segment::of(curve);
        match runs.last_mut() {
            Some(run)
                if run
                    .last()
                    .is_some_and(|(_, last)| near(last.p1, segment.p0)) =>
            {
                run.push((index, segment));
            }
            _ => runs.push(vec![(index, segment)]),
        }
    }
    runs
}

fn is_open_run(run: &[(usize, Segment)], path_open: bool) -> bool {
    path_open
        || match (run.first(), run.last()) {
            (Some((_, first)), Some((_, last))) => !near(first.p0, last.p1),
            _ => false,
        }
}

/// The edges of closed regions; every other edge is an open run of its own.
fn loop_edges(network: &VectorNetwork) -> HashSet<&str> {
    let edges: HashMap<&str, &VectorEdge> = network
        .edges
        .iter()
        .map(|edge| (edge.id.as_str(), edge))
        .collect();
    let vertices: HashSet<&str> = network.vertices.iter().map(|v| v.id.as_str()).collect();
    let mut out = HashSet::new();
    for region in &network.regions {
        if region.open || region.edge_ids.is_empty() {
            continue;
        }
        let Some(mut remaining) = region
            .edge_ids
            .iter()
            .map(|id| edges.get(id.as_str()).copied())
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        let first = remaining.remove(0);
        let mut current = first.b.as_str();
        let mut ids = vec![first.a.as_str()];
        while !remaining.is_empty() {
            let Some(index) = remaining
                .iter()
                .position(|edge| edge.a == current || edge.b == current)
            else {
                break;
            };
            let edge = remaining.remove(index);
            ids.push(current);
            current = if edge.a == current { &edge.b } else { &edge.a };
        }
        if remaining.is_empty()
            && current == first.a
            && ids.len() >= 3
            && ids.iter().all(|id| vertices.contains(id))
        {
            out.extend(region.edge_ids.iter().map(String::as_str));
        }
    }
    out
}

fn headed_curves(
    curves: &[CubicCurve],
    path_open: bool,
    thickness: f64,
    start: Option<&str>,
    end: Option<&str>,
    marks: &mut Vec<HeadMark>,
) -> Vec<CubicCurve> {
    let mut out = Vec::new();
    for run in runs_of(curves) {
        let as_written = |out: &mut Vec<CubicCurve>| {
            out.extend(run.iter().map(|(index, _)| curves[*index].clone()));
        };
        let (Some(&(_, first)), Some(&(_, last))) = (run.first(), run.last()) else {
            continue;
        };
        if !is_open_run(&run, path_open) {
            as_written(&mut out);
            continue;
        }
        let head = start.zip(way_out(first));
        let tail = end.zip(way_out(last.reversed()));
        if let Some((name, way)) = head {
            marks.push(mark(name, point(first.p0.x, first.p0.y), way, thickness));
        }
        if let Some((name, way)) = tail {
            marks.push(mark(name, point(last.p1.x, last.p1.y), way, thickness));
        }
        let cut_start = head.map_or(0.0, |(name, _)| head_cut(name) * thickness);
        let cut_end = tail.map_or(0.0, |(name, _)| head_cut(name) * thickness);
        if cut_start <= 0.0 && cut_end <= 0.0 {
            as_written(&mut out);
            continue;
        }
        let mut left = run.clone();
        if cut_start > 0.0 {
            left = trim_start(&left, cut_start);
        }
        if cut_end > 0.0 {
            left = trim_end(&left, cut_end);
        }
        // A curve that was cut is rounded once, after both its ends were.
        out.extend(left.into_iter().map(|(index, segment)| {
            Segment {
                p0: point(segment.p0.x, segment.p0.y),
                c1: point(segment.c1.x, segment.c1.y),
                c2: point(segment.c2.x, segment.c2.y),
                p1: point(segment.p1.x, segment.p1.y),
            }
            .curve(curves[index].id.clone())
        }));
    }
    out
}

fn headed_network(
    network: &VectorNetwork,
    thickness: f64,
    start: Option<&str>,
    end: Option<&str>,
    marks: &mut Vec<HeadMark>,
) -> VectorNetwork {
    let in_loop = loop_edges(network);
    let mut degree: HashMap<&str, usize> = HashMap::new();
    for edge in &network.edges {
        for id in [&edge.a, &edge.b] {
            *degree.entry(id.as_str()).or_default() += 1;
        }
    }
    let mut vertices: HashMap<&str, Point> = network
        .vertices
        .iter()
        .map(|v| {
            (
                v.id.as_str(),
                Point {
                    x: f64::from(v.x),
                    y: f64::from(v.y),
                },
            )
        })
        .collect();
    let mut moved: HashSet<&str> = HashSet::new();
    let mut gone: HashSet<&str> = HashSet::new();
    for edge in &network.edges {
        let (Some(&a), Some(&b)) = (vertices.get(edge.a.as_str()), vertices.get(edge.b.as_str()))
        else {
            continue;
        };
        let Some(way) = unit(b, a).filter(|_| !in_loop.contains(edge.id.as_str())) else {
            continue;
        };
        let back = Point {
            x: -way.x,
            y: -way.y,
        };
        let head = start.filter(|_| degree.get(edge.a.as_str()) == Some(&1));
        let tail = end.filter(|_| degree.get(edge.b.as_str()) == Some(&1));
        if let Some(name) = head {
            marks.push(mark(name, point(a.x, a.y), way, thickness));
        }
        if let Some(name) = tail {
            marks.push(mark(name, point(b.x, b.y), back, thickness));
        }
        let from = head.map_or(0.0, |name| head_cut(name) * thickness);
        let to = tail.map_or(0.0, |name| head_cut(name) * thickness);
        if from + to >= distance(a, b) {
            gone.insert(edge.id.as_str());
            continue;
        }
        if from > 0.0 {
            vertices.insert(&edge.a, point(a.x + back.x * from, a.y + back.y * from));
            moved.insert(&edge.a);
        }
        if to > 0.0 {
            vertices.insert(&edge.b, point(b.x + way.x * to, b.y + way.y * to));
            moved.insert(&edge.b);
        }
    }
    let mut out = network.clone();
    #[allow(clippy::cast_possible_truncation)]
    for vertex in &mut out.vertices {
        if moved.contains(vertex.id.as_str())
            && let Some(p) = vertices.get(vertex.id.as_str())
        {
            vertex.x = p.x as f32;
            vertex.y = p.y as f32;
        }
    }
    out.edges.retain(|edge| !gone.contains(edge.id.as_str()));
    out
}

/// The line and the heads of one stroke of this width with these heads. Heads are on open runs
/// only; in a network, at the ends of edges that meet no other edge. A run shorter than what its
/// heads take is not stroked.
#[must_use]
pub fn head_geometry(
    surface: &NodeSurface,
    thickness: f32,
    start: Option<&str>,
    end: Option<&str>,
) -> HeadedStroke {
    let mut out = HeadedStroke {
        curves: surface.curves.clone(),
        network: surface.network.clone(),
        marks: Vec::new(),
    };
    if (start.is_none() && end.is_none()) || thickness.is_nan() || thickness <= 0.0 {
        return out;
    }
    let thickness = f64::from(thickness);
    if let Some(curves) = &surface.curves {
        let path_open = surface.path_open == Some(true);
        out.curves = Some(headed_curves(
            curves,
            path_open,
            thickness,
            start,
            end,
            &mut out.marks,
        ));
    }
    if let Some(network) = &surface.network {
        out.network = Some(headed_network(
            network,
            thickness,
            start,
            end,
            &mut out.marks,
        ));
    }
    out
}

/// Whether a stroke has a head at either end.
#[must_use]
pub fn has_heads(stroke: &StrokeLayer) -> bool {
    stroke.start_head.is_some() || stroke.end_head.is_some()
}

/// Whether the path of a surface has a run that heads can stand on.
#[must_use]
pub fn has_open_run(surface: &NodeSurface) -> bool {
    let path_open = surface.path_open == Some(true);
    if surface.curves.as_ref().is_some_and(|curves| {
        runs_of(curves)
            .iter()
            .any(|run| is_open_run(run, path_open))
    }) {
        return true;
    }
    surface.network.as_ref().is_some_and(|network| {
        let in_loop = loop_edges(network);
        network
            .edges
            .iter()
            .any(|edge| !in_loop.contains(edge.id.as_str()))
    })
}

/// How far the visible strokes and their heads stand out from the path, in px.
#[must_use]
pub fn drawn_reach(surface: &NodeSurface) -> f32 {
    let mut reach = 0.0_f32;
    let strokes = surface.strokes.as_deref().unwrap_or_default();
    let open = strokes.iter().any(has_heads) && has_open_run(surface);
    for stroke in strokes {
        if !stroke.visible || stroke.thickness.is_nan() || stroke.thickness <= 0.0 {
            continue;
        }
        let outside = match stroke.align {
            StrokeAlign::Outer => stroke.thickness,
            StrokeAlign::Center => stroke.thickness / 2.0,
            StrokeAlign::Inner => 0.0,
        };
        reach = reach.max(outside);
        if open {
            for head in [&stroke.start_head, &stroke.end_head].into_iter().flatten() {
                #[allow(clippy::cast_possible_truncation)]
                let stands = head_reach(head) as f32 * stroke.thickness;
                reach = reach.max(stands);
            }
        }
    }
    reach
}

/// The box around the heads of the visible strokes, in px of the layer box: `(x, y, width,
/// height)`. `None` without heads.
#[must_use]
pub fn head_bounds(surface: &NodeSurface) -> Option<(f32, f32, f32, f32)> {
    let mut points: Vec<(f32, f32)> = Vec::new();
    for stroke in surface.strokes.iter().flatten() {
        if !stroke.visible || !has_heads(stroke) {
            continue;
        }
        let headed = head_geometry(
            surface,
            stroke.thickness,
            stroke.start_head.as_deref(),
            stroke.end_head.as_deref(),
        );
        for head in headed.marks {
            match head {
                HeadMark::Polygon(corners) => points.extend(corners.iter().map(|p| (p.x, p.y))),
                HeadMark::Circle { center, radius } => points.extend([
                    (center.x - radius, center.y - radius),
                    (center.x + radius, center.y + radius),
                ]),
            }
        }
    }
    let (first, rest) = points.split_first()?;
    let (mut left, mut top, mut right, mut bottom) = (first.0, first.1, first.0, first.1);
    for (x, y) in rest {
        left = left.min(*x);
        top = top.min(*y);
        right = right.max(*x);
        bottom = bottom.max(*y);
    }
    Some((left, top, right - left, bottom - top))
}

// ---------------------------------------------------------------- the required feature

/// Whether a saved style holds a head.
pub(crate) fn document_uses_shapes(document: &crate::Document) -> bool {
    document
        .styles
        .iter()
        .any(|style| style.strokes.iter().flatten().any(has_heads))
}

/// Whether a layer needs [`SHAPES_FEATURE`]: a shape, or a head on a stroke, its own or one an
/// instance changes.
pub(crate) fn node_uses_shapes(node: &Node) -> bool {
    node.shape.as_ref().is_some_and(|shape| !shape.is_null())
        || node
            .surface
            .as_ref()
            .and_then(|surface| surface.strokes.as_ref())
            .is_some_and(|strokes| strokes.iter().any(has_heads))
        || node.overrides.iter().any(|(key, value)| {
            key.ends_with("surface.strokes")
                && value.as_array().is_some_and(|strokes| {
                    strokes.iter().any(|stroke| {
                        stroke.get("start_head").is_some() || stroke.get("end_head").is_some()
                    })
                })
        })
}

/// A component keeps nothing of this feature beside its layers.
pub(crate) fn component_uses_shapes(_component: &Component) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/shape-geometry-cases.json"
        ))
        .unwrap()
    }

    fn list<'a>(value: &'a Value, key: &str) -> &'a Vec<Value> {
        value[key].as_array().unwrap()
    }

    #[allow(clippy::cast_possible_truncation)]
    fn numbers(row: &Value) -> Vec<f32> {
        row.as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_f64().unwrap() as f32)
            .collect()
    }

    fn rows(value: &Value) -> Vec<Vec<f32>> {
        value.as_array().unwrap().iter().map(numbers).collect()
    }

    fn written(curves: &[CubicCurve]) -> Vec<Vec<f32>> {
        curves
            .iter()
            .map(|c| {
                vec![
                    c.p0.x, c.p0.y, c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p1.x, c.p1.y,
                ]
            })
            .collect()
    }

    fn line(cases: &Value, name: &str) -> NodeSurface {
        let curves = rows(&cases["lines"][name])
            .iter()
            .enumerate()
            .map(|(i, r)| CubicCurve {
                id: format!("c{i}"),
                p0: Vec2 { x: r[0], y: r[1] },
                c1: Vec2 { x: r[2], y: r[3] },
                c2: Vec2 { x: r[4], y: r[5] },
                p1: Vec2 { x: r[6], y: r[7] },
            })
            .collect();
        NodeSurface {
            curves: Some(curves),
            ..NodeSurface::default()
        }
    }

    /// The straight sides of a closed outline with handles at the thirds.
    fn sides(vertices: &Value) -> Vec<Vec<f32>> {
        let points: Vec<Point> = vertices
            .as_array()
            .unwrap()
            .iter()
            .map(|v| Point {
                x: v[0].as_f64().unwrap(),
                y: v[1].as_f64().unwrap(),
            })
            .collect();
        let curves: Vec<CubicCurve> = (0..points.len())
            .map(|i| straight(points[i], points[(i + 1) % points.len()]).curve(String::new()))
            .collect();
        written(&curves)
    }

    #[test]
    fn outlines_are_those_of_the_shared_cases() {
        for case in list(&cases(), "outlines") {
            let name = &case["name"];
            let got = written(&shape_outline(
                &case["shape"],
                case["width"].as_f64().unwrap(),
                case["height"].as_f64().unwrap(),
            ));
            if let Some(vertices) = case.get("vertices") {
                assert_eq!(got, sides(vertices), "{name}");
            } else if let Some(curves) = case.get("curves") {
                assert_eq!(got, rows(curves), "{name}");
            } else {
                assert_eq!(got.len() as u64, case["count"].as_u64().unwrap(), "{name}");
                let first = rows(&case["first"]);
                assert_eq!(got[..first.len()], first[..], "{name}");
            }
        }
    }

    #[test]
    fn heads_are_those_of_the_shared_cases() {
        let cases = cases();
        for case in list(&cases, "heads") {
            let name = &case["name"];
            let surface = line(&cases, case["line"].as_str().unwrap());
            #[allow(clippy::cast_possible_truncation)]
            let thickness = case["thickness"].as_f64().unwrap() as f32;
            let got = head_geometry(
                &surface,
                thickness,
                case["start"].as_str(),
                case["end"].as_str(),
            );
            let curves = written(got.curves.as_deref().unwrap_or_default());
            match case.get("curves") {
                Some(Value::String(_)) => {
                    assert_eq!(
                        curves,
                        rows(&cases["lines"][case["line"].as_str().unwrap()])
                    );
                }
                Some(expected) => assert_eq!(curves, rows(expected), "{name}"),
                None => {}
            }
            let marks: Vec<Value> = got
                .marks
                .iter()
                .map(|mark| match mark {
                    HeadMark::Circle { center, radius } => {
                        json!({"circle": [center.x, center.y, radius]})
                    }
                    HeadMark::Polygon(points) => {
                        json!({"polygon": points.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()})
                    }
                })
                .collect();
            let floats = |marks: &[Value]| -> Vec<Vec<f32>> {
                marks
                    .iter()
                    .flat_map(|mark| match mark.get("circle") {
                        Some(circle) => vec![numbers(circle)],
                        None => rows(&mark["polygon"]),
                    })
                    .collect()
            };
            assert_eq!(floats(&marks), floats(list(case, "marks")), "{name}");
        }
    }

    #[test]
    fn heads_stand_on_the_free_ends_of_a_network() {
        for case in list(&cases(), "networks") {
            let surface = NodeSurface {
                network: Some(serde_json::from_value(case["network"].clone()).unwrap()),
                ..NodeSurface::default()
            };
            let got = head_geometry(&surface, 2.0, case["start"].as_str(), case["end"].as_str());
            for vertex in &got.network.unwrap().vertices {
                assert_eq!(
                    vec![vertex.x, vertex.y],
                    numbers(&case["vertices"][&vertex.id]),
                    "{}",
                    vertex.id
                );
            }
            assert_eq!(got.marks.len() as u64, case["marks"].as_u64().unwrap());
        }
    }

    #[test]
    fn strokes_and_heads_reach_as_the_shared_cases_say() {
        let cases = cases();
        for case in list(&cases, "reach") {
            let mut surface = line(&cases, case["line"].as_str().unwrap());
            let strokes = list(case, "strokes").iter().map(|given| {
                let mut stroke = json!({
                    "id": "s", "visible": true, "thickness": 2, "align": "center", "cap": "butt",
                    "join": "miter", "dash": [], "color": {"r": 0, "g": 0, "b": 0, "a": 255},
                });
                for (key, value) in given.as_object().unwrap() {
                    stroke[key] = value.clone();
                }
                serde_json::from_value(stroke).unwrap()
            });
            surface.strokes = Some(strokes.collect());
            assert_eq!(
                f64::from(drawn_reach(&surface)),
                case["reach"].as_f64().unwrap(),
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn layers_are_read_or_refused_as_the_shared_cases_say() {
        for case in list(&cases(), "layers") {
            let name = &case["name"];
            let base = json!({
                "asset_ref": null, "children": [], "component_ref": null,
                "geometry": {"x": 0, "y": 0, "width": 100, "height": 100, "rotation": 0},
                "id": "layer", "kind": case["kind"], "layout": "none", "locked": false,
                "max": [1000, 1000], "min": [0, 0], "name": "layer", "overrides": {},
                "paint": "none", "parent_id": "root", "semantic_role": null,
                "size_mode": ["fixed", "fixed"], "visible": true,
            });
            let mut root = base.clone();
            root["id"] = json!("root");
            root["kind"] = json!("frame");
            root["parent_id"] = Value::Null;
            root["children"] = json!(["layer"]);
            let mut layer = base;
            for key in ["shape", "surface"] {
                if let Some(value) = case.get(key) {
                    layer[key] = value.clone();
                }
            }
            let document = json!({
                "manifest": {
                    "format_version": 1, "document_id": "d", "project_id": "p", "title": "T",
                    "created_at": "2026-12-26T00:00:00Z", "updated_at": "2026-12-26T00:00:00Z",
                    "pages": [{"id": "pg", "name": "P", "nodes": [root, layer],
                               "ordered_root_ids": ["root"]}],
                    "active_branch": null, "revision": 1,
                },
                "tokens": [], "components": [],
            });
            let read = crate::from_json(&document.to_string())
                .and_then(|document| crate::validate(&document).map(|()| document));
            match case["error"].as_str() {
                Some(error) => {
                    let got = read.expect_err(&name.to_string()).to_string();
                    assert!(got.contains(error), "{name}: {got}");
                }
                None => {
                    read.unwrap_or_else(|error| panic!("{name}: {error}"));
                }
            }
        }
    }
}
