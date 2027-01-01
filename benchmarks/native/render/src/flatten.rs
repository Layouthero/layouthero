//! Flatten sibling layers into one path of several runs, in the first
//! layer's frame. Rotation and position of every part are applied; the
//! parts themselves are not changed here.

use lh_core::surface::{CubicCurve, NodeSurface, Vec2};
use lh_core::{Geometry, NodeKind};
use serde_json::Value;

/// The most layers a flatten may take.
pub const MAX_FLATTEN_LAYERS: usize = 100;
/// The most curves a flatten may produce.
pub const MAX_FLATTEN_CURVES: usize = 20_000;

/// One layer to flatten, as the caller reads it from the document.
#[derive(Debug, Clone)]
pub struct FlattenPart {
    pub kind: NodeKind,
    pub shape: Option<Value>,
    pub surface: Option<NodeSurface>,
    pub geometry: Geometry,
}

/// Why a flatten is refused.
#[derive(Debug, Clone, PartialEq)]
pub enum FlattenError {
    /// More than [`MAX_FLATTEN_LAYERS`] layers.
    TooManyLayers,
    /// More than [`MAX_FLATTEN_CURVES`] curves in the result.
    TooManyCurves,
    Text,
    Image,
    Instance,
    /// A boolean operation other than union.
    Boolean(String),
    /// A union with a visible stroke would leave lines showing.
    VisibleStroke,
    /// A part has no geometry to flatten.
    NoGeometry,
}

impl FlattenError {
    /// Stable code for the interface and the command log.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::TooManyLayers => "too-many-layers",
            Self::TooManyCurves => "too-many-curves",
            Self::Text => "text-layer",
            Self::Image => "image-layer",
            Self::Instance => "instance-layer",
            Self::Boolean(_) => "boolean-operation",
            Self::VisibleStroke => "visible-stroke",
            Self::NoGeometry => "no-geometry",
        }
    }
}

impl std::fmt::Display for FlattenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooManyLayers => write!(f, "flatten takes at most {MAX_FLATTEN_LAYERS} layers"),
            Self::TooManyCurves => write!(f, "flatten makes more than {MAX_FLATTEN_CURVES} curves"),
            Self::Text => write!(f, "text cannot be flattened"),
            Self::Image => write!(f, "a picture cannot be flattened"),
            Self::Instance => write!(f, "an instance cannot be flattened"),
            Self::Boolean(op) => write!(f, "a {op} cannot be flattened; only a union can"),
            Self::VisibleStroke => write!(f, "a union with a visible stroke cannot be flattened"),
            Self::NoGeometry => write!(f, "a layer has no geometry to flatten"),
        }
    }
}

impl std::error::Error for FlattenError {}

/// The flattened path, in the first part's local frame.
#[derive(Debug, Clone, PartialEq)]
pub struct FlattenResult {
    pub curves: Vec<CubicCurve>,
    pub path_open: bool,
    pub fill_rule: Option<Value>,
    /// The kept layer's box after reboxing to enclose the curves.
    pub geometry: Geometry,
    /// `path_box` for the result, as the pencil and pen set it.
    pub path_box: Option<Value>,
}

/// Flatten `parts` into one path. The first part keeps its place: the
/// result is written in its frame.
pub fn flatten_parts(parts: &[FlattenPart]) -> Result<FlattenResult, FlattenError> {
    if parts.len() > MAX_FLATTEN_LAYERS {
        return Err(FlattenError::TooManyLayers);
    }
    let Some(first) = parts.first() else {
        return Err(FlattenError::NoGeometry);
    };
    for part in parts {
        match part.kind {
            NodeKind::Text => return Err(FlattenError::Text),
            NodeKind::Image => return Err(FlattenError::Image),
            NodeKind::Instance => return Err(FlattenError::Instance),
            _ => {}
        }
        if let Some(boolean) = part.surface.as_ref().and_then(|s| s.boolean_op.as_ref())
            && boolean.op != "union"
        {
            return Err(FlattenError::Boolean(boolean.op.clone()));
        }
    }
    if parts.len() > 1
        && parts.iter().any(|part| {
            part.surface
                .as_ref()
                .and_then(|s| s.strokes.as_ref())
                .is_some_and(|strokes| strokes.iter().any(|s| s.visible && s.thickness > 0.0))
        })
    {
        return Err(FlattenError::VisibleStroke);
    }
    let mut curves: Vec<CubicCurve> = Vec::new();
    let mut path_open = false;
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    let mut needs_nonzero = false;
    for part in parts {
        let (local, open, nonzero) = local_curves(part)?;
        needs_nonzero |= nonzero;
        if open {
            path_open = true;
        }
        let start = curves.len();
        for curve in local {
            let mut moved = curve;
            move_curve(&mut moved, &part.geometry);
            unmove_curve(&mut moved, &first.geometry);
            curves.push(moved);
        }
        ranges.push((start, curves.len()));
    }
    if curves.is_empty() {
        return Err(FlattenError::NoGeometry);
    }
    if curves.len() > MAX_FLATTEN_CURVES {
        return Err(FlattenError::TooManyCurves);
    }
    // Under nonzero, overlapping parts drawn in opposite directions cut a
    // hole. Turn a part round as a whole when its outer ring runs the other
    // way than the first part's.
    let mut flipped = false;
    if let Some(first_sign) = outer_sign(&curves[..ranges[0].1]) {
        for (start, end) in &ranges[1..] {
            if outer_sign(&curves[*start..*end]).is_some_and(|sign| sign != first_sign) {
                reverse_part(&mut curves[*start..*end]);
                flipped = true;
            }
        }
    }
    let fill_rule = if needs_nonzero || flipped {
        Some(serde_json::json!("nonzero"))
    } else {
        None
    };
    let (geometry, path_box) = if parts.len() > 1 {
        rebox(&mut curves, first.geometry)
    } else {
        (first.geometry, None)
    };
    for (index, curve) in curves.iter_mut().enumerate() {
        curve.id = format!("flat-{index}");
    }
    Ok(FlattenResult {
        curves,
        path_open,
        fill_rule,
        geometry,
        path_box,
    })
}

/// Split a part's curves into runs at gaps, reverse the run order and each
/// run, so the part as a whole runs the other way.
fn reverse_part(curves: &mut [CubicCurve]) {
    let mut runs: Vec<Vec<CubicCurve>> = Vec::new();
    for curve in curves.iter() {
        let chained = runs
            .last_mut()
            .and_then(|run| run.last())
            .is_some_and(|prev| {
                (prev.p1.x - curve.p0.x).abs() <= 1.0e-3 && (prev.p1.y - curve.p0.y).abs() <= 1.0e-3
            });
        if chained {
            runs.last_mut().unwrap().push(curve.clone());
        } else {
            runs.push(vec![curve.clone()]);
        }
    }
    let mut out: Vec<CubicCurve> = Vec::with_capacity(curves.len());
    for run in runs.into_iter().rev() {
        for mut curve in run.into_iter().rev() {
            std::mem::swap(&mut curve.p0, &mut curve.p1);
            std::mem::swap(&mut curve.c1, &mut curve.c2);
            out.push(curve);
        }
    }
    for (slot, curve) in curves.iter_mut().zip(out) {
        *slot = curve;
    }
}

/// The direction of a part's first closed run, as the sign of its area.
fn outer_sign(curves: &[CubicCurve]) -> Option<bool> {
    let mut run: Vec<&CubicCurve> = Vec::new();
    for curve in curves {
        if !run.is_empty()
            && let Some(prev) = run.last()
            && ((prev.p1.x - curve.p0.x).abs() > 1.0e-3 || (prev.p1.y - curve.p0.y).abs() > 1.0e-3)
        {
            break;
        }
        run.push(curve);
    }
    if run.len() < 2 {
        return None;
    }
    let first = run[0];
    let last = run[run.len() - 1];
    if (first.p0.x - last.p1.x).abs() > 1.0e-3 || (first.p0.y - last.p1.y).abs() > 1.0e-3 {
        return None;
    }
    let mut sum = 0.0;
    let mut points: Vec<(f32, f32)> = run.iter().map(|c| (c.p0.x, c.p0.y)).collect();
    points.push((last.p1.x, last.p1.y));
    for pair in points.windows(2) {
        sum += pair[0].0 * pair[1].1 - pair[1].0 * pair[0].1;
    }
    Some(sum > 0.0)
}

/// The box enclosing every curve point, translated into that box, with the
/// first part's rotation. The position is chosen so no point moves on the
/// page: the centre shifts by the rotation of the change in size and origin.
fn rebox(curves: &mut [CubicCurve], first: Geometry) -> (Geometry, Option<Value>) {
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for curve in curves.iter() {
        for point in [curve.p0, curve.c1, curve.c2, curve.p1] {
            min_x = min_x.min(point.x);
            min_y = min_y.min(point.y);
            max_x = max_x.max(point.x);
            max_y = max_y.max(point.y);
        }
    }
    let (width, height) = (max_x - min_x, max_y - min_y);
    for curve in curves.iter_mut() {
        for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
            point.x -= min_x;
            point.y -= min_y;
        }
    }
    let (cx, cy) = (first.x + first.width / 2.0, first.y + first.height / 2.0);
    let (sin, cos) = first.rotation.to_radians().sin_cos();
    let (dx, dy) = (
        (width - first.width) / 2.0 + min_x,
        (height - first.height) / 2.0 + min_y,
    );
    let (ccx, ccy) = (cx + dx * cos - dy * sin, cy + dx * sin + dy * cos);
    (
        Geometry {
            x: ccx - width / 2.0,
            y: ccy - height / 2.0,
            width,
            height,
            rotation: first.rotation,
        },
        Some(serde_json::json!({ "width": width, "height": height })),
    )
}

/// The part's curves in its own frame, whether any run is open, and whether
/// the part needs nonzero fill (a hole, or `fill_rule` written as nonzero).
fn local_curves(part: &FlattenPart) -> Result<(Vec<CubicCurve>, bool, bool), FlattenError> {
    let (width, height) = (part.geometry.width, part.geometry.height);
    if !(width > 0.0 && height > 0.0) {
        return Err(FlattenError::NoGeometry);
    }
    if let Some(shape) = part.shape.as_ref().filter(|value| !value.is_null()) {
        let surface = lh_core::shapes::shape_surface(shape, part.surface.as_ref(), width, height);
        let hole = shape.get("kind").and_then(Value::as_str) == Some("arc")
            && shape.get("inner").and_then(Value::as_f64).unwrap_or(0.0) > 0.0;
        let nonzero = hole
            || part
                .surface
                .as_ref()
                .and_then(|s| s.fill_rule.as_ref())
                .and_then(Value::as_str)
                == Some("nonzero");
        return surface
            .curves
            .filter(|curves| !curves.is_empty())
            .map(|curves| (curves, false, nonzero))
            .ok_or(FlattenError::NoGeometry);
    }
    if let Some(surface) = part.surface.as_ref() {
        if surface
            .curves
            .as_ref()
            .is_some_and(|curves| !curves.is_empty())
        {
            let stretched = lh_core::path_box::stretched_surface(surface, width, height)
                .unwrap_or_else(|| surface.clone());
            let curves = stretched.curves.clone().unwrap_or_default();
            let nonzero = stretched.fill_rule.as_ref().and_then(Value::as_str) == Some("nonzero");
            return Ok((curves, run_open(&stretched), nonzero));
        }
        if let Some(network) = &surface.network {
            let runs = crate::surface_outline::network_runs(network);
            if runs.is_empty() {
                return Err(FlattenError::NoGeometry);
            }
            let open = runs
                .iter()
                .any(|run| !run.first().is_some_and(|first| run.last() == Some(first)));
            let nonzero = surface.fill_rule.as_ref().and_then(Value::as_str) == Some("nonzero");
            return Ok((
                runs.into_iter().flat_map(run_curves).collect(),
                open,
                nonzero,
            ));
        }
    }
    match part.kind {
        NodeKind::Rect => Ok((
            crate::surface_outline::box_curves(
                part.surface.as_ref().and_then(|s| s.corners.as_ref()),
                width,
                height,
            ),
            false,
            false,
        )),
        NodeKind::Ellipse => Ok((
            crate::surface_outline::ellipse_curves(width, height),
            false,
            false,
        )),
        _ => Err(FlattenError::NoGeometry),
    }
}

fn run_open(surface: &NodeSurface) -> bool {
    if surface.path_open == Some(true) {
        return true;
    }
    // A run that comes back to its start is closed; any other chain is open.
    let Some(curves) = &surface.curves else {
        return false;
    };
    // Each run is judged on its own: a gap starts a new run, and only a run
    // whose end comes back to its start is closed. A surface of several
    // closed rings is closed, gaps between the rings notwithstanding.
    let mut last: Option<(f32, f32)> = None;
    let mut first: Option<(f32, f32)> = None;
    let mut open = false;
    let close_run = |first: Option<(f32, f32)>, last: Option<(f32, f32)>| {
        first.is_some_and(|first| {
            last.is_some_and(|last| {
                (first.0 - last.0).abs() <= 1.0e-3 && (first.1 - last.1).abs() <= 1.0e-3
            })
        })
    };
    for curve in curves {
        let start = (curve.p0.x, curve.p0.y);
        if last.is_some_and(|prev| {
            (prev.0 - start.0).abs() > 1.0e-3 || (prev.1 - start.1).abs() > 1.0e-3
        }) {
            open |= !close_run(first, last);
            first = Some(start);
        }
        first = first.or(Some(start));
        last = Some((curve.p1.x, curve.p1.y));
    }
    open || !close_run(first, last)
}

fn run_curves(run: Vec<(f32, f32)>) -> Vec<CubicCurve> {
    run.windows(2)
        .enumerate()
        .map(|(index, pair)| {
            let (p0, p1) = (pair[0], pair[1]);
            CubicCurve {
                id: format!("flat-run-{index}"),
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
        })
        .collect()
}

/// The inverse of [`move_curve`]: rotate by the opposite angle about the
/// box centre, then take the box's corner off.
fn unmove_curve(curve: &mut CubicCurve, geometry: &Geometry) {
    for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
        if geometry.rotation != 0.0 {
            let (cx, cy) = (
                geometry.x + geometry.width / 2.0,
                geometry.y + geometry.height / 2.0,
            );
            let (sin, cos) = (-geometry.rotation).to_radians().sin_cos();
            let (dx, dy) = (point.x - cx, point.y - cy);
            point.x = cx + dx * cos - dy * sin;
            point.y = cy + dx * sin + dy * cos;
        }
        point.x -= geometry.x;
        point.y -= geometry.y;
    }
}

/// Move a curve from its own frame into a parent's frame by `geometry`:
/// translate by the box's corner, then rotate about the box centre.
fn move_curve(curve: &mut CubicCurve, geometry: &Geometry) {
    for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
        point.x += geometry.x;
        point.y += geometry.y;
        if geometry.rotation != 0.0 {
            let (cx, cy) = (
                geometry.x + geometry.width / 2.0,
                geometry.y + geometry.height / 2.0,
            );
            let (sin, cos) = geometry.rotation.to_radians().sin_cos();
            let (dx, dy) = (point.x - cx, point.y - cy);
            point.x = cx + dx * cos - dy * sin;
            point.y = cy + dx * sin + dy * cos;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::surface::CornerRadii;

    fn rect(x: f32, y: f32, w: f32, h: f32) -> FlattenPart {
        FlattenPart {
            kind: NodeKind::Rect,
            shape: None,
            surface: None,
            geometry: Geometry {
                x,
                y,
                width: w,
                height: h,
                rotation: 0.0,
            },
        }
    }

    #[test]
    fn two_rects_become_two_runs_in_the_first_frame() {
        let got =
            flatten_parts(&[rect(10.0, 10.0, 20.0, 20.0), rect(40.0, 10.0, 20.0, 20.0)]).unwrap();
        assert_eq!(got.curves.len(), 8);
        assert!(!got.path_open);
        // The second box starts at (30, 0) in the first box's frame.
        assert_eq!((got.curves[4].p0.x, got.curves[4].p0.y), (30.0, 0.0));
    }

    #[test]
    fn a_rotated_part_is_moved_into_the_first_frame() {
        let mut turned = rect(30.0, 10.0, 20.0, 10.0);
        turned.geometry.rotation = 90.0;
        let got = flatten_parts(&[rect(10.0, 10.0, 20.0, 20.0), turned]).unwrap();
        // Rotated 90 degrees about its centre (40, 15): its top-left corner
        // (30, 10) goes to (45, 5), which is (35, -5) in the first frame;
        // reboxing to the enclosing box (y from -5) shifts it to (35, 0).
        assert_eq!((got.curves[4].p0.x, got.curves[4].p0.y), (35.0, 0.0));
        assert_eq!(
            got.geometry,
            Geometry {
                x: 10.0,
                y: 5.0,
                width: 35.0,
                height: 25.0,
                rotation: 0.0
            }
        );
    }

    #[test]
    fn a_shape_and_an_ellipse_flatten() {
        let mut star = FlattenPart {
            kind: NodeKind::Rect,
            shape: Some(serde_json::json!({"kind": "polygon", "sides": 4})),
            surface: None,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
        };
        star.surface = None;
        let ellipse = FlattenPart {
            kind: NodeKind::Ellipse,
            shape: None,
            surface: None,
            geometry: Geometry {
                x: 50.0,
                y: 0.0,
                width: 40.0,
                height: 20.0,
                rotation: 0.0,
            },
        };
        let got = flatten_parts(&[star, ellipse]).unwrap();
        assert_eq!(got.curves.len(), 8, "got {}", got.curves.len());
        // The ellipse run starts at its top, (50 + 20, 0).
        assert_eq!((got.curves[4].p0.x, got.curves[4].p0.y), (70.0, 0.0));
    }

    #[test]
    fn text_pictures_and_instances_are_refused() {
        for kind in [NodeKind::Text, NodeKind::Image, NodeKind::Instance] {
            let part = FlattenPart {
                kind,
                shape: None,
                surface: None,
                geometry: Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 10.0,
                    height: 10.0,
                    rotation: 0.0,
                },
            };
            let err = flatten_parts(&[part]).unwrap_err();
            assert!(
                matches!(
                    err,
                    FlattenError::Text | FlattenError::Image | FlattenError::Instance
                ),
                "{err}"
            );
        }
    }

    #[test]
    fn a_subtract_is_refused_and_a_union_with_a_stroke_is_refused() {
        let mut part = rect(0.0, 0.0, 10.0, 10.0);
        part.surface = Some(NodeSurface {
            boolean_op: Some(lh_core::surface::BooleanDef {
                op: "subtract".into(),
                argument_ids: vec![],
            }),
            ..Default::default()
        });
        assert_eq!(
            flatten_parts(&[part]).unwrap_err().code(),
            "boolean-operation"
        );
        let mut stroked = rect(0.0, 0.0, 10.0, 10.0);
        stroked.surface = Some(NodeSurface {
            strokes: Some(vec![lh_core::surface::StrokeLayer {
                id: "s".into(),
                visible: true,
                thickness: 2.0,
                align: lh_core::surface::StrokeAlign::Center,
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
            }]),
            ..Default::default()
        });
        let err = flatten_parts(&[rect(0.0, 0.0, 10.0, 10.0), stroked]).unwrap_err();
        assert_eq!(err.code(), "visible-stroke");
    }

    #[test]
    fn more_than_a_hundred_layers_is_refused() {
        let parts: Vec<FlattenPart> = (0..101)
            .map(|i| rect(i as f32 * 10.0, 0.0, 10.0, 10.0))
            .collect();
        assert_eq!(flatten_parts(&parts).unwrap_err().code(), "too-many-layers");
    }

    #[test]
    fn an_arc_with_a_hole_keeps_nonzero() {
        let mut part = rect(0.0, 0.0, 40.0, 40.0);
        part.shape =
            Some(serde_json::json!({"kind": "arc", "start": 0, "sweep": 360, "inner": 0.5}));
        let got = flatten_parts(&[part]).unwrap();
        assert_eq!(
            got.fill_rule,
            Some(serde_json::json!("nonzero")),
            "a ring flattened without nonzero fills its hole"
        );
    }

    #[test]
    fn a_part_running_the_other_way_is_turned_round() {
        let first = FlattenPart {
            kind: NodeKind::Ellipse,
            shape: None,
            surface: None,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
        };
        let mut reversed = crate::surface_outline::ellipse_curves(40.0, 40.0);
        reversed.reverse();
        for curve in &mut reversed {
            std::mem::swap(&mut curve.p0, &mut curve.p1);
            std::mem::swap(&mut curve.c1, &mut curve.c2);
        }
        let second = FlattenPart {
            kind: NodeKind::Rect,
            shape: None,
            surface: Some(NodeSurface {
                curves: Some(reversed),
                ..Default::default()
            }),
            geometry: Geometry {
                x: 20.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
        };
        let got = flatten_parts(&[first, second]).unwrap();
        assert_eq!(got.fill_rule, Some(serde_json::json!("nonzero")));
        // Both runs now wind the same way: the first curve of each run starts
        // at the top of its ellipse.
        assert_eq!((got.curves[0].p0.x, got.curves[0].p0.y), (20.0, 0.0));
        assert_eq!((got.curves[4].p0.x, got.curves[4].p0.y), (40.0, 0.0));
    }

    #[test]
    fn a_ring_filled_ring_by_ring_keeps_its_hole_when_turned() {
        let first = rect(0.0, 0.0, 40.0, 40.0);
        // A ring with a hole, each ring wound the other way than the first
        // part, as a ring-by-ring surface without a fill_rule.
        let mut outer = crate::surface_outline::box_curves(None, 40.0, 40.0);
        outer.reverse();
        for curve in outer.iter_mut() {
            std::mem::swap(&mut curve.p0, &mut curve.p1);
            std::mem::swap(&mut curve.c1, &mut curve.c2);
        }
        let inner = crate::surface_outline::box_curves(None, 20.0, 20.0);
        let mut curves = outer;
        for curve in inner {
            let mut moved = curve;
            moved.p0.x += 10.0;
            moved.p0.y += 10.0;
            moved.c1.x += 10.0;
            moved.c1.y += 10.0;
            moved.c2.x += 10.0;
            moved.c2.y += 10.0;
            moved.p1.x += 10.0;
            moved.p1.y += 10.0;
            curves.push(moved);
        }
        let second = FlattenPart {
            kind: NodeKind::Rect,
            shape: None,
            surface: Some(NodeSurface {
                curves: Some(curves),
                ..Default::default()
            }),
            geometry: Geometry {
                x: 20.0,
                y: 0.0,
                width: 40.0,
                height: 40.0,
                rotation: 0.0,
            },
        };
        let got = flatten_parts(&[first, second]).unwrap();
        assert_eq!(got.fill_rule, Some(serde_json::json!("nonzero")));
        // Turning a part round reverses its run order too: the inner ring
        // comes first now, running the other way, and the outer ring runs
        // with the first part's. The hole survives.
        assert_ne!(outer_sign(&got.curves[..4]), outer_sign(&got.curves[4..8]));
        assert_eq!(outer_sign(&got.curves[..4]), outer_sign(&got.curves[8..]));
    }

    #[test]
    fn a_single_part_keeps_its_box() {
        let part = rect(10.0, 10.0, 20.0, 20.0);
        let got = flatten_parts(std::slice::from_ref(&part)).unwrap();
        assert_eq!(got.geometry, part.geometry);
        assert_eq!(got.path_box, None);
    }

    #[test]
    fn several_parts_get_the_enclosing_box() {
        let got =
            flatten_parts(&[rect(10.0, 10.0, 20.0, 20.0), rect(40.0, 10.0, 20.0, 20.0)]).unwrap();
        assert_eq!(
            got.geometry,
            Geometry {
                x: 10.0,
                y: 10.0,
                width: 50.0,
                height: 20.0,
                rotation: 0.0
            }
        );
        assert_eq!(
            got.path_box,
            Some(serde_json::json!({"width": 50.0, "height": 20.0}))
        );
        assert_eq!((got.curves[4].p0.x, got.curves[4].p0.y), (30.0, 0.0));
    }

    #[test]
    fn a_rotated_first_part_keeps_its_drawing() {
        let mut first = rect(10.0, 10.0, 20.0, 20.0);
        first.geometry.rotation = 90.0;
        let second = rect(40.0, 10.0, 20.0, 20.0);
        let got = flatten_parts(&[first, second]).unwrap();
        assert_eq!(got.geometry.rotation, 90.0);
        assert!(
            (got.geometry.width - 20.0).abs() < 1.0e-3
                && (got.geometry.height - 50.0).abs() < 1.0e-3,
            "{got:?}"
        );
        // Every curve point, mapped back through the new box, stands where
        // the first frame put it before reboxing.
        let mut probe = CubicCurve {
            id: "p".into(),
            p0: Vec2 { x: 0.0, y: 0.0 },
            c1: Vec2 { x: 0.0, y: 0.0 },
            c2: Vec2 { x: 0.0, y: 0.0 },
            p1: Vec2 { x: 0.0, y: 0.0 },
        };
        move_curve(
            &mut probe,
            &Geometry {
                x: 10.0,
                y: 10.0,
                width: 20.0,
                height: 20.0,
                rotation: 90.0,
            },
        );
        let before = (probe.p0.x, probe.p0.y);
        let mut shifted = got.curves[0].clone();
        move_curve(&mut shifted, &got.geometry);
        // The first curve starts at the old first-frame origin (0, 0).
        assert!(
            (shifted.p0.x - before.0).abs() < 1.0e-3 && (shifted.p0.y - before.1).abs() < 1.0e-3,
            "{shifted:?} vs {before:?}"
        );
    }

    #[test]
    fn a_rounded_rect_flattens_to_arcs() {
        let mut part = rect(0.0, 0.0, 40.0, 20.0);
        part.surface = Some(NodeSurface {
            corners: Some(CornerRadii {
                radii: [5.0, 5.0, 5.0, 5.0],
                smooth: 0.0,
                proportion_lock: false,
            }),
            ..Default::default()
        });
        let got = flatten_parts(&[part]).unwrap();
        // Four sides and four corner arcs.
        assert_eq!(got.curves.len(), 8);
    }
}
