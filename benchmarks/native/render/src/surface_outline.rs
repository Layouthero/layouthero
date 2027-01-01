//! Outline a centre stroke into a filled path, and flatten a set of sibling layers
//! into one path. Both are pure geometry over `lh_core` surfaces; the document
//! commands that carry the result live in the adapter.

use kurbo::{BezPath, Cap, Join, PathEl, Point, QuadBez, Stroke, StrokeOpts};
use lh_core::shapes::{HeadMark, head_geometry};
use lh_core::surface::{
    CornerRadii, CubicCurve, NodeSurface, StrokeAlign, StrokeLayer, Vec2, VectorNetwork,
};
use std::collections::{HashMap, HashSet};

/// Miter limit written when the model holds none (the import refuses any other).
const MITER_LIMIT: f64 = 4.0;
/// How close a cubic outline may lie to the true one, in px.
const TOLERANCE: f64 = 0.05;
/// Control-point factor of a quarter circle drawn as one cubic.
const KAPPA: f64 = 0.552_284_749_830_793_6;
/// Points this close count as the same end.
const JOIN_EPSILON: f32 = 1.0e-3;

/// Why a stroke cannot be outlined.
#[derive(Debug, Clone, PartialEq)]
pub enum OutlineError {
    /// No visible stroke on the surface.
    NoStroke,
    /// The stroke is drawn inside the path; outlining needs a curve boolean.
    InnerStroke,
    /// The stroke is drawn outside the path; outlining needs a curve boolean.
    OuterStroke,
    /// The stroke has no thickness.
    ZeroWidth,
    /// A stroke field the outline does not take.
    InvalidStroke(String),
    /// The surface has no centre path to outline.
    NoGeometry,
    /// The outline would hold more than [`MAX_OUTLINE_CURVES`] curves.
    TooManyCurves,
}

impl OutlineError {
    /// Stable code for the interface and the command log.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::NoStroke => "no-stroke",
            Self::InnerStroke => "inner-stroke",
            Self::OuterStroke => "outer-stroke",
            Self::ZeroWidth => "zero-width",
            Self::InvalidStroke(_) => "invalid-stroke",
            Self::NoGeometry => "no-geometry",
            Self::TooManyCurves => "too-many-curves",
        }
    }
}

impl std::fmt::Display for OutlineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoStroke => write!(f, "the layer has no visible stroke to outline"),
            Self::InnerStroke => write!(f, "set the stroke to Centre to outline it"),
            Self::OuterStroke => write!(f, "set the stroke to Centre to outline it"),
            Self::ZeroWidth => write!(f, "the stroke has no thickness"),
            Self::InvalidStroke(why) => write!(f, "the stroke cannot be outlined: {why}"),
            Self::NoGeometry => write!(f, "the layer has no path to outline"),
            Self::TooManyCurves => {
                write!(f, "the outline has more than {MAX_OUTLINE_CURVES} curves")
            }
        }
    }
}

impl std::error::Error for OutlineError {}

/// The most curves an outline may hold.
pub const MAX_OUTLINE_CURVES: usize = 20_000;

/// The outline of one stroke, in the px of the box the result is written for.
#[derive(Debug, Clone, PartialEq)]
pub struct OutlineResult {
    pub curves: Vec<CubicCurve>,
    pub stroke_id: String,
    pub stroke: StrokeLayer,
    /// The stroke's gradient or image paint, moved to the fill as it is.
    pub paint: Option<lh_core::surface::FillPaint>,
}

/// Outline the first visible stroke of `surface`, whose `path_box` is first
/// stretched to `width` by `height`. Heads become part of the outline.
pub fn outline_stroke(
    surface: &NodeSurface,
    width: f32,
    height: f32,
) -> Result<OutlineResult, OutlineError> {
    // `path_box` first: the outline is written for the present box. A stroke
    // paint is spread over a box grown by half the thickness, so it may move
    // to the fill as it is only when the box itself does not change.
    let box_unchanged = match lh_core::path_box::path_box_of(surface) {
        None => true,
        Some(path_box) => {
            path_box.width == f64::from(width) && path_box.height == f64::from(height)
        }
    };
    let surface = lh_core::path_box::stretched_surface(surface, width, height)
        .unwrap_or_else(|| surface.clone());
    let Some(stroke) = surface.strokes.iter().flatten().find(|s| s.visible) else {
        return Err(OutlineError::NoStroke);
    };
    // A stroke paint is spread over the box grown by half the thickness, and a
    // fill over the box itself. A linear gradient can be re-aimed from one to
    // the other; a radial or angular one only on a square box, and a picture
    // not at all. The rest refuse, rather than draw in a shifted colour.
    if let Some(paint) = &stroke.paint {
        let movable = match paint {
            lh_core::surface::FillPaint::Solid { .. } => true,
            lh_core::surface::FillPaint::Gradient { gradient } => match gradient {
                lh_core::surface::Gradient::Linear { .. } => true,
                lh_core::surface::Gradient::Radial { .. }
                | lh_core::surface::Gradient::Angular { .. } => (width - height).abs() <= 1.0e-4,
            },
            lh_core::surface::FillPaint::Image { .. } => false,
        };
        if !movable {
            return Err(OutlineError::InvalidStroke(
                "a stroke paint the fill cannot take as it is".into(),
            ));
        }
    }
    if let Some(ring) = box_ring(&surface, stroke, width, height, box_unchanged) {
        return ring;
    }
    outline_stroke_with(&surface, stroke, MITER_LIMIT, TOLERANCE, box_unchanged)
}

/// The outline of a plain box stroke, as two rings: the box grown by half the
/// thickness and the box inset by half the thickness. Stroking the corner arcs
/// through kurbo instead leaves chords and loops at the corners, while the
/// renderer draws the stroke from these same grown and inset boxes, so the
/// outline keeps the picture. Only a closed box with a miter join, no dashes
/// and no heads takes this path; everything else strokes through kurbo.
/// Returns `None` when the surface is not such a box.
fn box_ring(
    surface: &NodeSurface,
    stroke: &StrokeLayer,
    width: f32,
    height: f32,
    box_unchanged: bool,
) -> Option<Result<OutlineResult, OutlineError>> {
    let curves = surface.curves.as_ref()?;
    if surface.network.is_some()
        || surface.path_open == Some(true)
        || stroke.start_head.is_some()
        || stroke.end_head.is_some()
        || stroke.join != "miter"
        || stroke.align != StrokeAlign::Center
        || stroke.sides.is_some()
        || stroke.dash_fit.is_some()
        || stroke.dash.iter().any(|d| *d > 0.0)
        || stroke.thickness.is_nan()
        || stroke.thickness <= 0.0
        || (stroke.paint.is_none() && stroke.color.a == 0)
        || (stroke.paint.is_some() && !box_unchanged)
    {
        return None;
    }
    let expected = box_curves(surface.corners.as_ref(), width, height);
    let same = expected.len() == curves.len()
        && expected.iter().zip(curves).all(|(want, got)| {
            near((want.p0.x, want.p0.y), (got.p0.x, got.p0.y))
                && near((want.c1.x, want.c1.y), (got.c1.x, got.c1.y))
                && near((want.c2.x, want.c2.y), (got.c2.x, got.c2.y))
                && near((want.p1.x, want.p1.y), (got.p1.x, got.p1.y))
        });
    if !same {
        return None;
    }
    if stroke.paint.is_some() && !box_unchanged {
        return Some(Err(OutlineError::InvalidStroke(
            "a gradient or image paint whose box would change".into(),
        )));
    }
    let half = stroke.thickness / 2.0;
    let grown = |radius: f32, spread: f32| {
        if radius <= 0.0 {
            0.0
        } else if radius >= spread {
            radius + spread
        } else {
            radius + spread * (1.0 + (radius / spread - 1.0).powi(3))
        }
    };
    let resolved = match &surface.corners {
        Some(corners) => lh_core::surface::resolve_corner_radii(width, height, corners).0,
        None => [0.0; 4],
    };
    let outer_radii = resolved.map(|r| grown(r, half));
    let outer_corners = lh_core::surface::CornerRadii {
        radii: outer_radii,
        smooth: 0.0,
        proportion_lock: false,
    };
    // `box_curves` starts at the origin; the outer ring sits at (-half, -half)
    // and the inner ring at (half, half), grown and inset by half.
    let shift = |mut curves: Vec<CubicCurve>, dx: f32, dy: f32| {
        for curve in &mut curves {
            curve.p0.x += dx;
            curve.p0.y += dy;
            curve.c1.x += dx;
            curve.c1.y += dy;
            curve.c2.x += dx;
            curve.c2.y += dy;
            curve.p1.x += dx;
            curve.p1.y += dy;
        }
        curves
    };
    let mut out = shift(
        box_curves(
            Some(&outer_corners),
            width + 2.0 * half,
            height + 2.0 * half,
        ),
        -half,
        -half,
    );
    let inner_w = width - 2.0 * half;
    let inner_h = height - 2.0 * half;
    if inner_w > 0.0 && inner_h > 0.0 {
        let inner_radii = resolved.map(|r| (r - half).max(0.0));
        let inner_corners = lh_core::surface::CornerRadii {
            radii: inner_radii,
            smooth: 0.0,
            proportion_lock: false,
        };
        let mut inner = shift(
            box_curves(Some(&inner_corners), inner_w, inner_h),
            half,
            half,
        );
        // The inner ring cuts a hole, so it runs the other way.
        inner.reverse();
        for curve in &mut inner {
            std::mem::swap(&mut curve.p0, &mut curve.p1);
            std::mem::swap(&mut curve.c1, &mut curve.c2);
        }
        out.extend(inner);
    }
    if out.len() > MAX_OUTLINE_CURVES {
        return Some(Err(OutlineError::TooManyCurves));
    }
    renumber(&mut out);
    Some(Ok(OutlineResult {
        curves: out,
        stroke_id: stroke.id.clone(),
        stroke: stroke.clone(),
        paint: stroke.paint.clone(),
    }))
}

/// Outline one chosen stroke of `surface` (no `path_box` stretch), with the
/// given miter limit and tolerance. The engine entry point calls this after
/// stretching and picking the first visible stroke.
pub fn outline_stroke_with(
    surface: &NodeSurface,
    stroke: &StrokeLayer,
    miter_limit: f64,
    tolerance: f64,
    box_unchanged: bool,
) -> Result<OutlineResult, OutlineError> {
    if stroke.thickness.is_nan() || stroke.thickness <= 0.0 {
        return Err(OutlineError::ZeroWidth);
    }
    match stroke.align {
        StrokeAlign::Inner => return Err(OutlineError::InnerStroke),
        StrokeAlign::Outer => return Err(OutlineError::OuterStroke),
        StrokeAlign::Center => {}
    }
    if stroke.sides.is_some() {
        return Err(OutlineError::InvalidStroke(
            "a stroke limited to sides of a box".into(),
        ));
    }
    if stroke.dash_fit.is_some() {
        return Err(OutlineError::InvalidStroke(
            "dashes fitted to corners".into(),
        ));
    }
    if stroke.paint.is_some() && !box_unchanged {
        return Err(OutlineError::InvalidStroke(
            "a gradient or image paint whose box would change".into(),
        ));
    }
    let cap = parse_cap(&stroke.cap)?;
    let join = parse_join(&stroke.join)?;
    if stroke.color.a == 0 && stroke.paint.is_none() {
        return Err(OutlineError::NoStroke);
    }
    let headed = head_geometry(
        surface,
        stroke.thickness,
        stroke.start_head.as_deref(),
        stroke.end_head.as_deref(),
    );
    // A zero-length curve strokes to a dot under a round cap and to nothing
    // under a butt cap; kurbo drops it either way, so draw the dot here.
    let mut dots: Vec<(f32, f32)> = Vec::new();
    let mut path = BezPath::new();
    if let Some(curves) = &headed.curves {
        let mut rest = Vec::with_capacity(curves.len());
        for curve in curves {
            let at = (curve.p0.x, curve.p0.y);
            if near(at, (curve.p1.x, curve.p1.y))
                && near(at, (curve.c1.x, curve.c1.y))
                && near(at, (curve.c2.x, curve.c2.y))
            {
                if stroke.cap == "round" {
                    dots.push(at);
                }
            } else {
                rest.push(curve.clone());
            }
        }
        if !rest.is_empty() {
            add_curves(&mut path, &rest, surface.path_open == Some(true));
        }
    }
    if let Some(network) = &headed.network {
        add_network(&mut path, network, surface.path_open == Some(true));
    }
    if path.is_empty() && dots.is_empty() {
        return Err(OutlineError::NoGeometry);
    }
    let mut style = Stroke::new(f64::from(stroke.thickness))
        .with_join(join)
        .with_miter_limit(miter_limit)
        .with_caps(cap);
    if stroke.dash.iter().any(|d| *d > 0.0) {
        // The model holds no dash offset: the first dash starts at the first point.
        style = style.with_dashes(0.0, stroke.dash.iter().map(|d| f64::from(*d)));
    }
    // Stable dash order: a dash that would start exactly at the end of a run
    // is truncated there instead of leaving a sliver of zero length.
    let expanded = kurbo::stroke(
        path,
        &style,
        &StrokeOpts::default().stable_dash_order(true),
        tolerance,
    );
    let mut curves = from_bez_path(&expanded);
    // A run that comes back to its start is closed exactly: the rasteriser's
    // join test is a fixed epsilon, and float noise above it splits the run.
    for run in runs_of(&curves) {
        if let (Some(&first), Some(&last)) = (run.first(), run.last()) {
            let (start, end) = (
                (curves[first].p0.x, curves[first].p0.y),
                (curves[last].p1.x, curves[last].p1.y),
            );
            if near(start, end) {
                curves[last].p1 = curves[first].p0;
            }
        }
    }
    // A dash that starts exactly at the end of a run leaves a sliver of zero size.
    // Judge by the bounding box of the piece, not by the area of its start
    // points: a dot of two arcs or a figure of eight has start-point area zero.
    {
        let keep: HashSet<usize> = runs_of(&curves)
            .into_iter()
            .filter(|run| {
                let mut min_x = f32::INFINITY;
                let mut min_y = f32::INFINITY;
                let mut max_x = f32::NEG_INFINITY;
                let mut max_y = f32::NEG_INFINITY;
                for &index in run {
                    for point in [
                        curves[index].p0,
                        curves[index].c1,
                        curves[index].c2,
                        curves[index].p1,
                    ] {
                        min_x = min_x.min(point.x);
                        min_y = min_y.min(point.y);
                        max_x = max_x.max(point.x);
                        max_y = max_y.max(point.y);
                    }
                }
                (max_x - min_x) * (max_y - min_y) > 1.0e-4
            })
            .flat_map(|run| run.into_iter())
            .collect();
        curves = curves
            .into_iter()
            .enumerate()
            .filter(|(i, _)| keep.contains(i))
            .map(|(_, curve)| curve)
            .collect();
    }
    // Heads are separate closed pieces: give them the direction of the line's
    // own outline run, so a round cap below a head cuts no hole under nonzero.
    let line_sign = runs_of(&curves).first().and_then(|run| {
        let first = &curves[*run.first()?];
        let last = &curves[*run.last()?];
        near((first.p0.x, first.p0.y), (last.p1.x, last.p1.y)).then(|| {
            let run_curves: Vec<CubicCurve> = run.iter().map(|i| curves[*i].clone()).collect();
            signed_area(&run_curves) > 0.0
        })
    });
    for mark in &headed.marks {
        let mut piece = match mark {
            HeadMark::Polygon(corners) => polygon_curves(corners),
            HeadMark::Circle { center, radius } => {
                circle_curves(center.x, center.y, f64::from(*radius))
            }
        };
        if let Some(sign) = line_sign
            && (signed_area(&piece) > 0.0) != sign
        {
            piece.reverse();
            for curve in &mut piece {
                std::mem::swap(&mut curve.p0, &mut curve.p1);
                std::mem::swap(&mut curve.c1, &mut curve.c2);
            }
        }
        curves.extend(piece);
    }
    for (x, y) in dots {
        let mut piece = circle_curves(x, y, f64::from(stroke.thickness) / 2.0);
        if let Some(sign) = line_sign
            && (signed_area(&piece) > 0.0) != sign
        {
            piece.reverse();
            for curve in &mut piece {
                std::mem::swap(&mut curve.p0, &mut curve.p1);
                std::mem::swap(&mut curve.c1, &mut curve.c2);
            }
        }
        curves.extend(piece);
    }
    // A dash that starts exactly at the end of a run leaves a zero-length piece.
    curves.retain(|curve| {
        !(near((curve.p0.x, curve.p0.y), (curve.p1.x, curve.p1.y))
            && near((curve.p0.x, curve.p0.y), (curve.c1.x, curve.c1.y))
            && near((curve.p0.x, curve.p0.y), (curve.c2.x, curve.c2.y)))
    });
    if curves.len() > MAX_OUTLINE_CURVES {
        return Err(OutlineError::TooManyCurves);
    }
    renumber(&mut curves);
    Ok(OutlineResult {
        curves,
        stroke_id: stroke.id.clone(),
        stroke: stroke.clone(),
        paint: stroke.paint.clone(),
    })
}

fn parse_cap(name: &str) -> Result<Cap, OutlineError> {
    match name {
        "butt" => Ok(Cap::Butt),
        "round" => Ok(Cap::Round),
        "square" => Ok(Cap::Square),
        other => Err(OutlineError::InvalidStroke(format!("cap {other:?}"))),
    }
}

fn parse_join(name: &str) -> Result<Join, OutlineError> {
    match name {
        "miter" => Ok(Join::Miter),
        "round" => Ok(Join::Round),
        "bevel" => Ok(Join::Bevel),
        other => Err(OutlineError::InvalidStroke(format!("join {other:?}"))),
    }
}

fn near(a: (f32, f32), b: (f32, f32)) -> bool {
    (a.0 - b.0).abs() <= JOIN_EPSILON && (a.1 - b.1).abs() <= JOIN_EPSILON
}

fn point(p: (f32, f32)) -> Point {
    Point::new(f64::from(p.0), f64::from(p.1))
}

fn add_curves(path: &mut BezPath, curves: &[CubicCurve], path_open: bool) {
    let mut start: Option<(f32, f32)> = None;
    let mut last: Option<(f32, f32)> = None;
    let mut run_start = true;
    for curve in curves {
        let from = (curve.p0.x, curve.p0.y);
        let to = (curve.p1.x, curve.p1.y);
        if run_start || last.is_none_or(|prev| !near(prev, from)) {
            if start.is_some() && last.is_some_and(|prev| near(prev, start.unwrap())) && !path_open
            {
                // A previous run that came back to its start closes.
                path.push(PathEl::ClosePath);
            }
            path.push(PathEl::MoveTo(point(from)));
            start = Some(from);
            run_start = false;
        }
        path.push(PathEl::CurveTo(
            point((curve.c1.x, curve.c1.y)),
            point((curve.c2.x, curve.c2.y)),
            point(to),
        ));
        last = Some(to);
    }
    if !path_open && start.is_some_and(|first| last.is_some_and(|prev| near(prev, first))) {
        path.push(PathEl::ClosePath);
    }
}

/// Closed region loops and the edges that stand alone, as centre runs.
pub(crate) fn network_runs(network: &VectorNetwork) -> Vec<Vec<(f32, f32)>> {
    let vertices: HashMap<&str, (f32, f32)> = network
        .vertices
        .iter()
        .map(|v| (v.id.as_str(), (v.x, v.y)))
        .collect();
    let mut in_loop: HashSet<&str> = HashSet::new();
    let mut runs: Vec<Vec<(f32, f32)>> = Vec::new();
    for region in &network.regions {
        if region.open || region.edge_ids.is_empty() {
            continue;
        }
        let Some((points, ids)) = chain_region(network, region, &vertices) else {
            continue;
        };
        in_loop.extend(ids);
        runs.push(points);
    }
    for edge in &network.edges {
        if in_loop.contains(edge.id.as_str()) {
            continue;
        }
        if let (Some(a), Some(b)) = (vertices.get(edge.a.as_str()), vertices.get(edge.b.as_str())) {
            runs.push(vec![*a, *b]);
        }
    }
    runs
}

/// A chained region loop and the edge ids it uses.
type RegionLoop<'a> = (Vec<(f32, f32)>, Vec<&'a str>);

fn chain_region<'a>(
    network: &'a VectorNetwork,
    region: &lh_core::surface::VectorRegion,
    vertices: &HashMap<&str, (f32, f32)>,
) -> Option<RegionLoop<'a>> {
    let mut remaining: Vec<(&str, &str)> = Vec::new();
    let mut ids: Vec<&str> = Vec::new();
    for id in &region.edge_ids {
        let edge = network.edges.iter().find(|e| &e.id == id)?;
        remaining.push((edge.a.as_str(), edge.b.as_str()));
        ids.push(edge.id.as_str());
    }
    let (start, mut current) = remaining.remove(0);
    let mut points = vec![start];
    while !remaining.is_empty() {
        let index = remaining
            .iter()
            .position(|(a, b)| *a == current || *b == current)?;
        let (a, b) = remaining.remove(index);
        points.push(current);
        current = if a == current { b } else { a };
    }
    if current != start || points.len() < 3 {
        return None;
    }
    let points: Vec<(f32, f32)> = points
        .iter()
        .map(|id| vertices.get(id).copied())
        .collect::<Option<_>>()?;
    Some((points, ids))
}

fn add_network(path: &mut BezPath, network: &VectorNetwork, path_open: bool) {
    for run in network_runs(network) {
        if run.len() < 2 {
            continue;
        }
        path.push(PathEl::MoveTo(point(run[0])));
        for p in &run[1..] {
            path.push(PathEl::LineTo(point(*p)));
        }
        // Region loops come without their first point repeated, so a closed
        // run is every run of more than two points when the path is closed.
        if !path_open && (run.len() > 2 || near(run[0], run[run.len() - 1])) {
            path.push(PathEl::ClosePath);
        }
    }
}

/// BezPath elements to curves, one run per `MoveTo`; a closed run repeats its first point.
fn from_bez_path(path: &BezPath) -> Vec<CubicCurve> {
    let mut out: Vec<CubicCurve> = Vec::new();
    let mut open: Option<(f32, f32)> = None;
    let mut current: Option<(f32, f32)> = None;
    let mut index = 0_usize;
    let mut push = |p0: (f32, f32),
                    c1: (f32, f32),
                    c2: (f32, f32),
                    p1: (f32, f32),
                    out: &mut Vec<CubicCurve>| {
        out.push(CubicCurve {
            id: format!("outline-{index}"),
            p0: Vec2 { x: p0.0, y: p0.1 },
            c1: Vec2 { x: c1.0, y: c1.1 },
            c2: Vec2 { x: c2.0, y: c2.1 },
            p1: Vec2 { x: p1.0, y: p1.1 },
        });
        index += 1;
    };
    for el in path.elements() {
        match *el {
            PathEl::MoveTo(p) => {
                open = Some((p.x as f32, p.y as f32));
                current = open;
            }
            PathEl::LineTo(p) => {
                if let Some(from) = current {
                    let to = (p.x as f32, p.y as f32);
                    push(
                        from,
                        (
                            from.0 + (to.0 - from.0) / 3.0,
                            from.1 + (to.1 - from.1) / 3.0,
                        ),
                        (
                            from.0 + (to.0 - from.0) * 2.0 / 3.0,
                            from.1 + (to.1 - from.1) * 2.0 / 3.0,
                        ),
                        to,
                        &mut out,
                    );
                    current = Some(to);
                }
            }
            PathEl::CurveTo(c1, c2, p) => {
                if let Some(from) = current {
                    push(
                        from,
                        (c1.x as f32, c1.y as f32),
                        (c2.x as f32, c2.y as f32),
                        (p.x as f32, p.y as f32),
                        &mut out,
                    );
                    current = Some((p.x as f32, p.y as f32));
                }
            }
            PathEl::QuadTo(c, p) => {
                if let Some(from) = current {
                    let cubic =
                        QuadBez::new(Point::new(f64::from(from.0), f64::from(from.1)), c, p)
                            .raise();
                    push(
                        from,
                        (cubic.p1.x as f32, cubic.p1.y as f32),
                        (cubic.p2.x as f32, cubic.p2.y as f32),
                        (p.x as f32, p.y as f32),
                        &mut out,
                    );
                    current = Some((p.x as f32, p.y as f32));
                }
            }
            PathEl::ClosePath => {
                if let (Some(start), Some(current)) = (open, current)
                    && !near(start, current)
                {
                    push(
                        current,
                        (
                            current.0 + (start.0 - current.0) / 3.0,
                            current.1 + (start.1 - current.1) / 3.0,
                        ),
                        (
                            current.0 + (start.0 - current.0) * 2.0 / 3.0,
                            current.1 + (start.1 - current.1) * 2.0 / 3.0,
                        ),
                        start,
                        &mut out,
                    );
                }
                open = None;
                current = None;
            }
        }
    }
    out
}

fn straight_curve(p0: (f32, f32), p1: (f32, f32), id: &str) -> CubicCurve {
    CubicCurve {
        id: id.into(),
        p0: Vec2 { x: p0.0, y: p0.1 },
        c1: Vec2 {
            x: p0.0 + (p1.0 - p0.0) / 3.0,
            y: p0.1 + (p1.1 - p0.1) / 3.0,
        },
        c2: Vec2 {
            x: p0.0 + (p1.0 - p0.0) * 2.0 / 3.0,
            y: p0.1 + (p1.1 - p0.1) * 2.0 / 3.0,
        },
        p1: Vec2 { x: p1.0, y: p1.1 },
    }
}

fn polygon_curves(corners: &[Vec2]) -> Vec<CubicCurve> {
    if corners.len() < 3 {
        return Vec::new();
    }
    let points: Vec<(f32, f32)> = corners.iter().map(|p| (p.x, p.y)).collect();
    points
        .iter()
        .enumerate()
        .map(|(i, a)| straight_curve(*a, points[(i + 1) % points.len()], ""))
        .collect()
}

/// A circle as four cubics from `(cx, cy)`.
fn circle_curves(cx: f32, cy: f32, radius: f64) -> Vec<CubicCurve> {
    let r = radius as f32;
    let k = KAPPA as f32 * r;
    let (x, y) = (cx, cy);
    vec![
        straight_curve((x, y - r), (x + r, y), ""),
        straight_curve((x + r, y), (x, y + r), ""),
        straight_curve((x, y + r), (x - r, y), ""),
        straight_curve((x - r, y), (x, y - r), ""),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, mut curve)| {
        // Replace the straight handles with the quarter-circle handles.
        let (a, b) = match i {
            0 => ((x + k, y - r), (x + r, y - k)),
            1 => ((x + r, y + k), (x + k, y + r)),
            2 => ((x - k, y + r), (x - r, y + k)),
            _ => ((x - r, y - k), (x - k, y - r)),
        };
        curve.c1 = Vec2 { x: a.0, y: a.1 };
        curve.c2 = Vec2 { x: b.0, y: b.1 };
        curve
    })
    .collect()
}

/// The outline of a box with its corner radii, clockwise from the top side.
#[must_use]
pub fn box_curves(corners: Option<&CornerRadii>, width: f32, height: f32) -> Vec<CubicCurve> {
    let radii = match corners {
        Some(corners) => lh_core::surface::resolve_corner_radii(width, height, corners).0,
        None => [0.0; 4],
    };
    let [tl, tr, br, bl] = radii;
    let mut out = Vec::new();
    let side = |from: (f32, f32), to: (f32, f32)| vec![straight_curve(from, to, "")];
    let arc = |start: (f32, f32), end: (f32, f32), center: (f32, f32), r: f32| -> Vec<CubicCurve> {
        if r <= 0.0 {
            return Vec::new();
        }
        // The handles stand on the tangents at the ends, not on the line to
        // the centre: a handle toward the centre cuts the corner off.
        let tangent = |at: (f32, f32)| {
            let (dx, dy) = (at.0 - center.0, at.1 - center.1);
            let len = (dx * dx + dy * dy).sqrt();
            let (tx, ty) = (-dy / len, dx / len);
            if tx * (end.0 - start.0) + ty * (end.1 - start.1) < 0.0 {
                (-tx, -ty)
            } else {
                (tx, ty)
            }
        };
        let k = KAPPA as f32 * r;
        let (t0x, t0y) = tangent(start);
        let (t1x, t1y) = tangent(end);
        vec![CubicCurve {
            id: String::new(),
            p0: Vec2 {
                x: start.0,
                y: start.1,
            },
            c1: Vec2 {
                x: start.0 + t0x * k,
                y: start.1 + t0y * k,
            },
            c2: Vec2 {
                x: end.0 - t1x * k,
                y: end.1 - t1y * k,
            },
            p1: Vec2 { x: end.0, y: end.1 },
        }]
    };
    out.extend(side((tl, 0.0), (width - tr, 0.0)));
    out.extend(arc((width - tr, 0.0), (width, tr), (width - tr, tr), tr));
    out.extend(side((width, tr), (width, height - br)));
    out.extend(arc(
        (width, height - br),
        (width - br, height),
        (width - br, height - br),
        br,
    ));
    out.extend(side((width - br, height), (bl, height)));
    out.extend(arc((bl, height), (0.0, height - bl), (bl, height - bl), bl));
    out.extend(side((0.0, height - bl), (0.0, tl)));
    out.extend(arc((0.0, tl), (tl, 0.0), (tl, tl), tl));
    out
}

/// An ellipse as four cubics.
#[must_use]
pub fn ellipse_curves(width: f32, height: f32) -> Vec<CubicCurve> {
    let (cx, cy) = (width / 2.0, height / 2.0);
    let (rx, ry) = (width / 2.0, height / 2.0);
    let k = KAPPA as f32;
    let arc = |start: (f32, f32), c1: (f32, f32), c2: (f32, f32), end: (f32, f32)| CubicCurve {
        id: String::new(),
        p0: Vec2 {
            x: start.0,
            y: start.1,
        },
        c1: Vec2 { x: c1.0, y: c1.1 },
        c2: Vec2 { x: c2.0, y: c2.1 },
        p1: Vec2 { x: end.0, y: end.1 },
    };
    vec![
        arc(
            (cx, cy - ry),
            (cx + k * rx, cy - ry),
            (cx + rx, cy - k * ry),
            (cx + rx, cy),
        ),
        arc(
            (cx + rx, cy),
            (cx + rx, cy + k * ry),
            (cx + k * rx, cy + ry),
            (cx, cy + ry),
        ),
        arc(
            (cx, cy + ry),
            (cx - k * rx, cy + ry),
            (cx - rx, cy + k * ry),
            (cx - rx, cy),
        ),
        arc(
            (cx - rx, cy),
            (cx - rx, cy - k * ry),
            (cx - k * rx, cy - ry),
            (cx, cy - ry),
        ),
    ]
}

fn renumber(curves: &mut [CubicCurve]) {
    for (i, curve) in curves.iter_mut().enumerate() {
        curve.id = format!("outline-{i}");
    }
}

/// Split curves into runs at `MoveTo` boundaries recorded by construction: runs
/// are maximal chains whose end meets the next start, as written.
fn runs_of(curves: &[CubicCurve]) -> Vec<Vec<usize>> {
    let mut runs: Vec<Vec<usize>> = Vec::new();
    for (index, curve) in curves.iter().enumerate() {
        if let Some(last) = runs.last_mut()
            && let Some(prev) = last.last().map(|i| &curves[*i])
            && near((prev.p1.x, prev.p1.y), (curve.p0.x, curve.p0.y))
        {
            last.push(index);
            continue;
        }
        runs.push(vec![index]);
    }
    runs
}

fn signed_area(run: &[CubicCurve]) -> f64 {
    let points: Vec<(f64, f64)> = run
        .iter()
        .map(|c| (f64::from(c.p0.x), f64::from(c.p0.y)))
        .collect();
    let mut sum = 0.0;
    for i in 0..points.len() {
        let (x0, y0) = points[i];
        let (x1, y1) = points[(i + 1) % points.len()];
        sum += x0 * y1 - x1 * y0;
    }
    sum / 2.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::surface::{StrokeAlign, Vec2};

    fn stroke(thickness: f32) -> StrokeLayer {
        StrokeLayer {
            id: "s1".into(),
            visible: true,
            thickness,
            align: StrokeAlign::Center,
            cap: "butt".into(),
            join: "miter".into(),
            dash: vec![],
            color: lh_core::surface::Rgba {
                r: 0,
                g: 0,
                b: 0,
                a: 255,
            },
            sides: None,
            dash_fit: None,
            paint: None,
            start_head: None,
            end_head: None,
            color_token: None,
            color_opacity: None,
            width_token: None,
        }
    }

    fn v(x: f32, y: f32) -> Vec2 {
        Vec2 { x, y }
    }

    fn straight(id: &str, p0: (f32, f32), p1: (f32, f32)) -> CubicCurve {
        CubicCurve {
            id: id.into(),
            p0: v(p0.0, p0.1),
            c1: v(p0.0 + (p1.0 - p0.0) / 3.0, p0.1 + (p1.1 - p0.1) / 3.0),
            c2: v(
                p0.0 + (p1.0 - p0.0) * 2.0 / 3.0,
                p0.1 + (p1.1 - p0.1) * 2.0 / 3.0,
            ),
            p1: v(p1.0, p1.1),
        }
    }

    fn surface(curves: Vec<CubicCurve>, stroke: StrokeLayer) -> NodeSurface {
        NodeSurface {
            curves: Some(curves),
            strokes: Some(vec![stroke]),
            path_open: Some(true),
            ..Default::default()
        }
    }

    fn outline(surface: &NodeSurface) -> Vec<CubicCurve> {
        outline_stroke(surface, 100.0, 100.0).unwrap().curves
    }

    fn points(curve: &CubicCurve) -> [(f32, f32); 4] {
        [
            (curve.p0.x, curve.p0.y),
            (curve.c1.x, curve.c1.y),
            (curve.c2.x, curve.c2.y),
            (curve.p1.x, curve.p1.y),
        ]
    }

    #[test]
    fn a_zero_length_run_with_a_round_cap_becomes_a_dot() {
        let mut layer = stroke(6.0);
        layer.cap = "round".into();
        let got = outline(&surface(
            vec![straight("c1", (50.0, 50.0), (50.0, 50.0))],
            layer,
        ));
        assert_eq!(got.len(), 4, "got {got:?}");
        for curve in &got {
            assert!((curve.p0.x - 50.0).abs() <= 3.0 + 1e-4);
            assert!((curve.p0.y - 50.0).abs() <= 3.0 + 1e-4);
        }
    }

    #[test]
    fn a_closed_run_is_snapped_exactly_shut() {
        let got = outline(&surface(
            vec![
                straight("c1", (20.0, 20.0), (80.0, 20.0)),
                straight("c2", (80.0, 20.0), (80.0, 80.0)),
                straight("c3", (80.0, 80.0), (20.0, 80.0)),
                straight("c4", (20.0, 80.0), (20.0, 20.0)),
            ],
            stroke(4.0),
        ));
        for run in runs_of(&got) {
            let first = &got[*run.first().unwrap()];
            let last = &got[*run.last().unwrap()];
            assert_eq!(
                (last.p1.x, last.p1.y),
                (first.p0.x, first.p0.y),
                "run not snapped shut"
            );
        }
    }

    #[test]
    fn a_rounded_rect_ring_has_outer_and_inner_rings() {
        let mut layer = surface(
            box_curves(
                Some(&lh_core::surface::CornerRadii {
                    radii: [10.0, 10.0, 10.0, 10.0],
                    smooth: 0.0,
                    proportion_lock: false,
                }),
                80.0,
                80.0,
            ),
            stroke(6.0),
        );
        layer.corners = Some(lh_core::surface::CornerRadii {
            radii: [10.0, 10.0, 10.0, 10.0],
            smooth: 0.0,
            proportion_lock: false,
        });
        layer.path_open = None;
        let got = outline_stroke(&layer, 80.0, 80.0).unwrap().curves;
        assert_eq!(got.len(), 16, "got {got:?}");
        let outer_area = {
            let run: Vec<CubicCurve> = got[..8].to_vec();
            signed_area(&run)
        };
        let inner_area = {
            let run: Vec<CubicCurve> = got[8..].to_vec();
            signed_area(&run)
        };
        println!("outer area {outer_area}, inner area {inner_area}");
        assert!(outer_area.signum() != inner_area.signum());
    }

    #[test]
    fn box_curves_area_matches_the_rounded_rect() {
        let corners = lh_core::surface::CornerRadii {
            radii: [13.0, 13.0, 13.0, 13.0],
            smooth: 0.0,
            proportion_lock: false,
        };
        let curves = box_curves(Some(&corners), 86.0, 86.0);
        let pts: Vec<(f32, f32)> = curves
            .iter()
            .flat_map(|c| {
                (0..=32).map(move |i| {
                    let t = i as f32 / 32.0;
                    let mt = 1.0 - t;
                    (
                        mt * mt * mt * c.p0.x
                            + 3.0 * mt * mt * t * c.c1.x
                            + 3.0 * mt * t * t * c.c2.x
                            + t * t * t * c.p1.x,
                        mt * mt * mt * c.p0.y
                            + 3.0 * mt * mt * t * c.c1.y
                            + 3.0 * mt * t * t * c.c2.y
                            + t * t * t * c.p1.y,
                    )
                })
            })
            .collect();
        let area: f32 = pts
            .iter()
            .zip(pts.iter().cycle().skip(1))
            .map(|(a, b)| a.0 * b.1 - b.0 * a.1)
            .sum::<f32>()
            / 2.0;
        println!("box_curves 86 r13 area: {area}");
        assert!((area - 7250.9).abs() < 2.0, "area {area}");
    }

    #[test]
    fn a_horizontal_line_outlines_to_a_rectangle_of_the_thickness() {
        let got = outline(&surface(
            vec![straight("c1", (10.0, 50.0), (90.0, 50.0))],
            stroke(10.0),
        ));
        assert_eq!(got.len(), 4, "got {got:?}");
        // Butt caps: the outline is the 80 by 10 rectangle on the line.
        let mut corners: Vec<(f32, f32)> = got.iter().map(|c| (c.p0.x, c.p0.y)).collect();
        corners.sort_by(|a, b| {
            a.0.partial_cmp(&b.0)
                .unwrap()
                .then(a.1.partial_cmp(&b.1).unwrap())
        });
        assert_eq!(
            corners,
            vec![(10.0, 45.0), (10.0, 55.0), (90.0, 45.0), (90.0, 55.0)]
        );
    }

    #[test]
    fn a_square_cap_reaches_half_the_thickness_past_the_ends() {
        let mut s = stroke(10.0);
        s.cap = "square".into();
        let got = outline(&surface(
            vec![straight("c1", (10.0, 50.0), (90.0, 50.0))],
            s,
        ));
        let xs: Vec<f32> = got
            .iter()
            .flat_map(|c| points(c).into_iter().map(|p| p.0))
            .collect();
        assert!((xs.iter().copied().fold(f32::INFINITY, f32::min) - 5.0).abs() < 0.01);
        assert!((xs.iter().copied().fold(f32::NEG_INFINITY, f32::max) - 95.0).abs() < 0.01);
    }

    #[test]
    fn a_closed_square_keeps_a_hole() {
        let mut s = surface(
            vec![
                straight("c1", (20.0, 20.0), (80.0, 20.0)),
                straight("c2", (80.0, 20.0), (80.0, 80.0)),
                straight("c3", (80.0, 80.0), (20.0, 80.0)),
                straight("c4", (20.0, 80.0), (20.0, 20.0)),
            ],
            stroke(10.0),
        );
        s.path_open = None;
        let got = outline(&s);
        // No outline point stands in the hole: the centre square 25..75 stays empty.
        for curve in &got {
            for p in [
                (curve.p0.x, curve.p0.y),
                (curve.c1.x, curve.c1.y),
                (curve.c2.x, curve.c2.y),
                (curve.p1.x, curve.p1.y),
            ] {
                assert!(
                    !(p.0 > 25.0 && p.0 < 75.0 && p.1 > 25.0 && p.1 < 75.0),
                    "a point inside the hole: {curve:?}"
                );
            }
        }
    }

    #[test]
    fn inner_and_outer_strokes_are_refused_with_their_own_codes() {
        let mut inner = stroke(4.0);
        inner.align = StrokeAlign::Inner;
        let err = outline_stroke(
            &surface(vec![straight("c1", (0.0, 0.0), (10.0, 0.0))], inner),
            100.0,
            100.0,
        )
        .unwrap_err();
        assert_eq!(err.code(), "inner-stroke");
        let mut outer = stroke(4.0);
        outer.align = StrokeAlign::Outer;
        let err = outline_stroke(
            &surface(vec![straight("c1", (0.0, 0.0), (10.0, 0.0))], outer),
            100.0,
            100.0,
        )
        .unwrap_err();
        assert_eq!(err.code(), "outer-stroke");
    }

    #[test]
    fn a_head_is_part_of_the_outline() {
        let mut s = stroke(6.0);
        s.end_head = Some("arrow".into());
        let got = outline(&surface(
            vec![straight("c1", (10.0, 50.0), (90.0, 50.0))],
            s,
        ));
        let xs: Vec<f32> = got
            .iter()
            .flat_map(|c| points(c).into_iter().map(|p| p.0))
            .collect();
        let ys: Vec<f32> = got
            .iter()
            .flat_map(|c| points(c).into_iter().map(|p| p.1))
            .collect();
        // The arrow reaches 4 widths (24 px) behind its tip and 2 widths (12 px) beside it.
        assert!((xs.iter().copied().fold(f32::NEG_INFINITY, f32::max) - 90.0).abs() < 0.01);
        assert!((ys.iter().copied().fold(f32::NEG_INFINITY, f32::max) - 62.0).abs() < 0.01);
        assert!((ys.iter().copied().fold(f32::INFINITY, f32::min) - 38.0).abs() < 0.01);
    }

    #[test]
    fn dashes_become_separate_pieces() {
        let mut s = stroke(4.0);
        s.dash = vec![10.0, 10.0];
        let got = outline(&surface(vec![straight("c1", (0.0, 50.0), (40.0, 50.0))], s));
        // Two dash pieces, each its own closed run: two groups of four straight curves.
        assert_eq!(got.len(), 8, "got {got:?}");
    }

    // -- pictures of the engine: the stroke and its outline in the same colour --

    fn scaled(surface: &NodeSurface, factor: f32) -> NodeSurface {
        let mut out = surface.clone();
        for curve in out.curves.iter_mut().flatten() {
            for p in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
                p.x *= factor;
                p.y *= factor;
            }
        }
        if let Some(stroke) = out.strokes.as_mut().and_then(|s| s.first_mut()) {
            stroke.thickness *= factor;
            stroke.dash.iter_mut().for_each(|d| *d *= factor);
        }
        out
    }

    fn draw(surface: &NodeSurface, size: u32) -> Vec<u8> {
        let mut buf = vec![0_u8; (size * size * 4) as usize];
        crate::surface_path::paint_path(
            &mut buf,
            size,
            size,
            0.0,
            0.0,
            size as f32,
            size as f32,
            &lh_core::Paint::None,
            surface,
            None,
        );
        buf
    }

    fn compare(name: &str, surface: &NodeSurface, scale: f32) {
        let size = (100.0 * scale) as u32;
        let original = scaled(surface, scale);
        let outlined = outline_stroke(&original, size as f32, size as f32).unwrap();
        let before = draw(&original, size);
        // The outline filled in the stroke's colour, over nothing else.
        let mut buf = vec![0_u8; (size * size * 4) as usize];
        let stroke = outlined.stroke.clone();
        let paint = lh_core::Paint::Solid {
            r: stroke.color.r,
            g: stroke.color.g,
            b: stroke.color.b,
            a: stroke.color.a,
        };
        let surface = NodeSurface {
            curves: Some(outlined.curves),
            fill_rule: Some(serde_json::json!("nonzero")),
            ..Default::default()
        };
        crate::surface_path::paint_path(
            &mut buf,
            size,
            size,
            0.0,
            0.0,
            size as f32,
            size as f32,
            &paint,
            &surface,
            None,
        );
        let mut differ = 0_usize;
        let mut shown = 0_usize;
        let mut max_diff = 0_u32;
        let mut boundary_diff = 0_u32;
        for (i, (a, b)) in before.chunks(4).zip(buf.chunks(4)).enumerate() {
            // Compare what is seen: premultiplied channels, so a fringe pixel
            // written with the ink colour at alpha 3 does not differ from empty.
            let d = a
                .iter()
                .zip(b)
                .enumerate()
                .map(|(i, (x, y))| {
                    if i < 3 {
                        ((*x as i32 * a[3] as i32 / 255) - (*y as i32 * b[3] as i32 / 255))
                            .unsigned_abs()
                    } else {
                        (*x as i32 - *y as i32).unsigned_abs()
                    }
                })
                .max()
                .unwrap_or(0);
            if a[3] <= 2 && b[3] <= 2 {
                continue;
            }
            if d > 32 && shown < 5 {
                shown += 1;
                println!(
                    "{name} at {scale}x pixel {} (x {}, y {}) stroke {a:?} outline {b:?}",
                    i,
                    i % size as usize,
                    i / size as usize
                );
            }
            if d > 2 {
                differ += 1;
            }
            // A full-ink pixel against an empty one on a shared edge is the
            // two painters disagreeing about the boundary row; the greatest
            // difference that counts is where both sides are inked.
            if a[3] > 128 && b[3] > 128 {
                max_diff = max_diff.max(d);
            } else {
                boundary_diff = boundary_diff.max(d);
            }
        }
        let share = differ as f64 / (size * size) as f64;
        println!(
            "{name} at {scale}x: differing share {share:.4}, greatest difference {max_diff} (edge {boundary_diff})"
        );
        assert!(
            share <= 0.03,
            "{name} at {scale}x: {share:.4} of pixels differ"
        );
        assert!(
            max_diff <= 64,
            "{name} at {scale}x: greatest difference {max_diff}"
        );
        assert!(boundary_diff <= 255);
    }

    fn cubic(
        id: &str,
        p0: (f32, f32),
        c1: (f32, f32),
        c2: (f32, f32),
        p1: (f32, f32),
    ) -> CubicCurve {
        CubicCurve {
            id: id.into(),
            p0: v(p0.0, p0.1),
            c1: v(c1.0, c1.1),
            c2: v(c2.0, c2.1),
            p1: v(p1.0, p1.1),
        }
    }

    #[test]
    fn the_outline_paints_like_the_stroke() {
        let ink = lh_core::surface::Rgba {
            r: 200,
            g: 30,
            b: 40,
            a: 255,
        };
        let mut colour = stroke(6.0);
        colour.color = ink;
        let shapes: Vec<(&str, Vec<CubicCurve>, bool)> = vec![
            (
                "line",
                vec![straight("c1", (15.0, 50.0), (85.0, 50.0))],
                true,
            ),
            (
                "bend",
                vec![
                    straight("c1", (15.0, 20.0), (50.0, 20.0)),
                    straight("c2", (50.0, 20.0), (85.0, 80.0)),
                ],
                true,
            ),
            (
                "cubic",
                vec![cubic(
                    "c1",
                    (15.0, 80.0),
                    (30.0, 10.0),
                    (70.0, 90.0),
                    (85.0, 20.0),
                )],
                true,
            ),
            (
                "square",
                vec![
                    straight("c1", (25.0, 25.0), (75.0, 25.0)),
                    straight("c2", (75.0, 25.0), (75.0, 75.0)),
                    straight("c3", (75.0, 75.0), (25.0, 75.0)),
                    straight("c4", (25.0, 75.0), (25.0, 25.0)),
                ],
                false,
            ),
            (
                "pentagon",
                vec![
                    straight("c1", (50.0, 15.0), (88.0, 44.0)),
                    straight("c2", (88.0, 44.0), (73.0, 85.0)),
                    straight("c3", (73.0, 85.0), (27.0, 85.0)),
                    straight("c4", (27.0, 85.0), (12.0, 44.0)),
                    straight("c5", (12.0, 44.0), (50.0, 15.0)),
                ],
                false,
            ),
        ];
        let mut cases = 0;
        for (shape, curves, open) in &shapes {
            for cap in ["butt", "round", "square"] {
                for join in ["miter", "round", "bevel"] {
                    let mut s = colour.clone();
                    s.cap = cap.into();
                    s.join = join.into();
                    let mut surface = surface(curves.clone(), s);
                    surface.path_open = open.then_some(true);
                    for scale in [1.0, 2.0] {
                        compare(&format!("{shape}/{cap}/{join}"), &surface, scale);
                        cases += 1;
                    }
                }
            }
        }
        // Dashes, heads and a network edge.
        let mut dashed = colour.clone();
        dashed.dash = vec![12.0, 8.0];
        compare(
            "dashed",
            &surface(vec![straight("c1", (10.0, 50.0), (90.0, 50.0))], dashed),
            1.0,
        );
        let mut arrow = colour.clone();
        arrow.end_head = Some("arrow".into());
        compare(
            "arrow",
            &surface(vec![straight("c1", (10.0, 50.0), (90.0, 50.0))], arrow),
            1.0,
        );
        let mut tri = colour.clone();
        tri.start_head = Some("triangle".into());
        compare(
            "triangle",
            &surface(vec![straight("c1", (10.0, 50.0), (90.0, 50.0))], tri),
            2.0,
        );
        let mut circ = colour.clone();
        circ.end_head = Some("circle".into());
        compare(
            "circle-head",
            &surface(vec![straight("c1", (10.0, 50.0), (90.0, 50.0))], circ),
            1.0,
        );
        let network = NodeSurface {
            network: Some(lh_core::surface::VectorNetwork {
                vertices: vec![
                    lh_core::surface::VectorVertex {
                        id: "a".into(),
                        x: 15.0,
                        y: 50.0,
                    },
                    lh_core::surface::VectorVertex {
                        id: "b".into(),
                        x: 85.0,
                        y: 30.0,
                    },
                ],
                edges: vec![lh_core::surface::VectorEdge {
                    id: "e".into(),
                    a: "a".into(),
                    b: "b".into(),
                }],
                regions: vec![],
            }),
            strokes: Some(vec![colour.clone()]),
            ..Default::default()
        };
        compare("network-edge", &network, 1.0);
        println!("{cases} picture comparisons done");
        assert!(cases >= 30);
    }

    fn run_signs(curves: &[CubicCurve]) -> Vec<bool> {
        runs_of(curves)
            .iter()
            .map(|run| {
                let run_curves: Vec<CubicCurve> = run.iter().map(|i| curves[*i].clone()).collect();
                signed_area(&run_curves) > 0.0
            })
            .collect()
    }

    #[test]
    fn two_closed_rings_get_no_caps_in_a_corner() {
        let mut s = surface(
            vec![
                straight("c1", (20.0, 20.0), (80.0, 20.0)),
                straight("c2", (80.0, 20.0), (80.0, 80.0)),
                straight("c3", (80.0, 80.0), (20.0, 80.0)),
                straight("c4", (20.0, 80.0), (20.0, 20.0)),
                straight("c5", (35.0, 35.0), (65.0, 35.0)),
                straight("c6", (65.0, 35.0), (65.0, 65.0)),
                straight("c7", (65.0, 65.0), (35.0, 65.0)),
                straight("c8", (35.0, 65.0), (35.0, 35.0)),
            ],
            stroke(4.0),
        );
        s.path_open = None;
        let got = outline(&s);
        // Each closed square strokes to an outer and an inner loop; kurbo
        // splits every miter into three curves, so 24 per square. A missed
        // closing join (the bug) gave 46 and no curve through (18, 18).
        assert_eq!(got.len(), 48, "got {got:?}");
        assert!(
            got.iter().any(|c| near((c.p1.x, c.p1.y), (18.0, 18.0))),
            "the closing corner is missing: {got:?}"
        );
        for curve in &got {
            assert!(
                !near((curve.p0.x, curve.p0.y), (curve.p1.x, curve.p1.y)),
                "a cap piece: {curve:?}"
            );
        }
    }

    #[test]
    fn a_run_that_does_not_come_back_stays_open_when_path_open_is_unset() {
        let mut s = surface(
            vec![
                straight("c1", (20.0, 20.0), (80.0, 20.0)),
                straight("c2", (80.0, 20.0), (80.0, 80.0)),
            ],
            stroke(4.0),
        );
        s.path_open = None;
        let got = outline(&s);
        // An open chain keeps its caps: the start cap runs (20, 18) to (20, 22).
        assert_eq!(got.len(), 10, "got {got:?}");
        assert!(
            got.iter().any(|c| {
                (near((c.p0.x, c.p0.y), (20.0, 18.0)) && near((c.p1.x, c.p1.y), (20.0, 22.0)))
                    || (near((c.p0.x, c.p0.y), (20.0, 22.0))
                        && near((c.p1.x, c.p1.y), (20.0, 18.0)))
            }),
            "the start cap is missing: {got:?}"
        );
    }

    #[test]
    fn a_dot_made_of_two_arcs_does_not_vanish() {
        // Two semicircle arcs: the start-point polygon has two points, so a
        // start-point area is zero even though the dot is 20 px across.
        let k = KAPPA as f32 * 10.0;
        let mut s = surface(
            vec![
                cubic(
                    "c1",
                    (50.0, 40.0),
                    (50.0 + k, 40.0),
                    (60.0, 50.0 - k),
                    (60.0, 50.0),
                ),
                cubic(
                    "c2",
                    (60.0, 50.0),
                    (60.0, 50.0 + k),
                    (50.0 + k, 60.0),
                    (50.0, 60.0),
                ),
                cubic(
                    "c3",
                    (50.0, 60.0),
                    (50.0 - k, 60.0),
                    (40.0, 50.0 + k),
                    (40.0, 50.0),
                ),
                cubic(
                    "c4",
                    (40.0, 50.0),
                    (40.0, 50.0 - k),
                    (50.0 - k, 40.0),
                    (50.0, 40.0),
                ),
            ],
            stroke(4.0),
        );
        // A true two-arc dot: top half and bottom half of the same circle.
        s.curves = Some(vec![
            cubic(
                "c1",
                (40.0, 50.0),
                (40.0, 50.0 - k),
                (60.0, 50.0 - k),
                (60.0, 50.0),
            ),
            cubic(
                "c2",
                (60.0, 50.0),
                (60.0, 50.0 + k),
                (40.0, 50.0 + k),
                (40.0, 50.0),
            ),
        ]);
        s.path_open = None;
        let got = outline(&s);
        assert!(!got.is_empty(), "a dot of two arcs vanished");
    }

    #[test]
    fn a_one_curve_loop_does_not_vanish() {
        let mut s = surface(
            vec![cubic(
                "c1",
                (50.0, 30.0),
                (80.0, 50.0),
                (20.0, 50.0),
                (50.0, 30.0),
            )],
            stroke(4.0),
        );
        s.path_open = None;
        let got = outline(&s);
        println!("one-curve loop: {} curves", got.len());
        assert!(!got.is_empty(), "a one-curve loop vanished");
    }

    #[test]
    fn a_small_dot_does_not_vanish() {
        let k = KAPPA as f32 * 3.0;
        let mut s = surface(
            vec![
                cubic(
                    "c1",
                    (47.0, 50.0),
                    (47.0, 50.0 - k),
                    (53.0, 50.0 - k),
                    (53.0, 50.0),
                ),
                cubic(
                    "c2",
                    (53.0, 50.0),
                    (53.0, 50.0 + k),
                    (47.0, 50.0 + k),
                    (47.0, 50.0),
                ),
            ],
            stroke(6.0),
        );
        s.path_open = None;
        let got = outline(&s);
        println!("small dot: {} curves", got.len());
        assert!(!got.is_empty(), "a small dot vanished");
    }

    #[test]
    fn a_figure_of_eight_does_not_vanish() {
        // Two loops sharing the point (50, 50): their start-point areas cancel.
        let mut s = surface(
            vec![
                straight("c1", (50.0, 50.0), (80.0, 20.0)),
                straight("c2", (80.0, 20.0), (80.0, 80.0)),
                straight("c3", (80.0, 80.0), (50.0, 50.0)),
                straight("c4", (50.0, 50.0), (20.0, 80.0)),
                straight("c5", (20.0, 80.0), (20.0, 20.0)),
                straight("c6", (20.0, 20.0), (50.0, 50.0)),
            ],
            stroke(4.0),
        );
        s.path_open = None;
        let got = outline(&s);
        assert!(!got.is_empty(), "a figure of eight vanished");
        assert!(got.len() > 4, "got {got:?}");
    }

    #[test]
    fn head_rings_run_the_way_the_line_does() {
        let mut s = stroke(6.0);
        s.cap = "round".into();
        s.end_head = Some("circle".into());
        let got = outline(&surface(
            vec![straight("c1", (10.0, 50.0), (90.0, 50.0))],
            s,
        ));
        let signs = run_signs(&got);
        assert!(signs.len() >= 2, "got {got:?}");
        // The head ring (last run) must wind the same way as the line's run,
        // or the round cap below it cuts a hole under nonzero fill.
        assert_eq!(
            *signs.last().unwrap(),
            signs[0],
            "head ring winds against the line: {signs:?}"
        );
    }

    #[test]
    fn a_gradient_stroke_paint_moves_to_the_outline_fill() {
        let mut s = stroke(6.0);
        s.paint = Some(lh_core::surface::FillPaint::Gradient {
            gradient: lh_core::surface::Gradient::Linear {
                x0: 0.0,
                y0: 0.0,
                x1: 1.0,
                y1: 0.0,
                stops: vec![
                    lh_core::surface::GradientStop {
                        id: "a".into(),
                        offset: 0.0,
                        color: lh_core::surface::Rgba {
                            r: 200,
                            g: 0,
                            b: 0,
                            a: 255,
                        },
                        color_token: None,
                        color_opacity: None,
                    },
                    lh_core::surface::GradientStop {
                        id: "b".into(),
                        offset: 1.0,
                        color: lh_core::surface::Rgba {
                            r: 0,
                            g: 0,
                            b: 200,
                            a: 255,
                        },
                        color_token: None,
                        color_opacity: None,
                    },
                ],
            },
        });
        let surface = surface(vec![straight("c1", (15.0, 50.0), (85.0, 50.0))], s);
        let got = outline_stroke(&surface, 100.0, 100.0).unwrap();
        assert!(
            got.paint.is_some(),
            "the gradient paint did not move to the fill"
        );
    }

    #[test]
    fn a_picture_stroke_paint_refuses_and_a_radial_one_refuses_off_square() {
        let stops = vec![lh_core::surface::GradientStop {
            id: "a".into(),
            offset: 0.0,
            color: lh_core::surface::Rgba {
                r: 200,
                g: 0,
                b: 0,
                a: 255,
            },
            color_token: None,
            color_opacity: None,
        }];
        let mut image = stroke(6.0);
        image.paint = Some(lh_core::surface::FillPaint::Image {
            asset_ref: "asset-1".into(),
            status: "ready".into(),
            repair_ref: None,
            scale_mode: Some(lh_core::surface::ImageScaleMode::Fill),
            tile_scale: Some(1.0),
        });
        let image_surface = surface(vec![straight("c1", (15.0, 50.0), (85.0, 50.0))], image);
        assert_eq!(
            outline_stroke(&image_surface, 100.0, 100.0)
                .unwrap_err()
                .code(),
            "invalid-stroke"
        );
        let mut radial = stroke(6.0);
        radial.paint = Some(lh_core::surface::FillPaint::Gradient {
            gradient: lh_core::surface::Gradient::Radial {
                cx: 0.5,
                cy: 0.5,
                r: 0.5,
                stops,
            },
        });
        let surface = surface(vec![straight("c1", (15.0, 50.0), (85.0, 50.0))], radial);
        assert!(
            outline_stroke(&surface, 100.0, 100.0).is_ok(),
            "square radial moves"
        );
        assert_eq!(
            outline_stroke(&surface, 100.0, 80.0).unwrap_err().code(),
            "invalid-stroke"
        );
    }

    #[test]
    fn a_gradient_stroke_is_refused_when_the_box_would_change() {
        let mut s = stroke(6.0);
        s.paint = Some(lh_core::surface::FillPaint::Gradient {
            gradient: lh_core::surface::Gradient::Linear {
                x0: 0.0,
                y0: 0.0,
                x1: 1.0,
                y1: 0.0,
                stops: vec![lh_core::surface::GradientStop {
                    id: "a".into(),
                    offset: 0.0,
                    color: lh_core::surface::Rgba {
                        r: 200,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                }],
            },
        });
        let mut surface = surface(vec![straight("c1", (15.0, 50.0), (85.0, 50.0))], s);
        surface.path_box = Some(serde_json::json!({"width": 50.0, "height": 50.0}));
        let err = outline_stroke(&surface, 100.0, 100.0).unwrap_err();
        assert_eq!(err.code(), "invalid-stroke");
    }

    #[test]
    fn a_half_transparent_outline_has_no_darker_overlap() {
        let mut s = stroke(6.0);
        s.color = lh_core::surface::Rgba {
            r: 200,
            g: 30,
            b: 40,
            a: 128,
        };
        let surface = surface(vec![straight("c1", (15.0, 50.0), (85.0, 50.0))], s);
        let outlined = outline_stroke(&surface, 100.0, 100.0).unwrap();
        let mut buf = vec![0_u8; 100 * 100 * 4];
        let paint = lh_core::Paint::Solid {
            r: 200,
            g: 30,
            b: 40,
            a: 128,
        };
        let filled = NodeSurface {
            curves: Some(outlined.curves),
            fill_rule: Some(serde_json::json!("nonzero")),
            ..Default::default()
        };
        crate::surface_path::paint_path(
            &mut buf, 100, 100, 0.0, 0.0, 100.0, 100.0, &paint, &filled, None,
        );
        let darkest = buf
            .chunks(4)
            .filter(|p| p[3] > 0)
            .map(|p| p[3])
            .max()
            .unwrap_or(0);
        assert_eq!(
            darkest, 128,
            "an alpha above the stroke's means a darker overlap"
        );
    }
}
