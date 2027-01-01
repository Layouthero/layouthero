//! V5-F07 "Pencil", `paint.path-box.1`: `surface.path_box` is the size the points of a path were written for.
//! They are drawn times box over `path_box`, so a resize stretches the path and nothing rewrites its points. Stroke
//! widths and heads keep their size. The TypeScript core (`pathBox.ts`) does the same; the cases are shared.

use serde_json::Value;

use crate::surface::{NodeSurface, Vec2};
use crate::{Component, MAX_COORDINATE, Node};

/// Required feature of a document with a `path_box`.
pub const PATH_BOX_FEATURE: &str = "paint.path-box.1";

/// The size the points were written for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PathBox {
    pub width: f64,
    pub height: f64,
}

/// Why a stored surface's `path_box` is refused.
#[must_use]
pub fn path_box_error(surface: &NodeSurface) -> Option<String> {
    let value = surface.path_box.as_ref().filter(|value| !value.is_null())?;
    let Some(map) = value.as_object() else {
        return Some("path_box must be an object".to_string());
    };
    if let Some(unknown) = map
        .keys()
        .find(|key| !matches!(key.as_str(), "width" | "height"))
    {
        return Some(format!("path_box has an unknown field \"{unknown}\""));
    }
    let side = |key: &str| {
        map.get(key)
            .and_then(Value::as_f64)
            .is_some_and(|n| (0.0..=f64::from(MAX_COORDINATE)).contains(&n))
    };
    if !side("width") || !side("height") {
        return Some(format!(
            "path_box.width and path_box.height must be from 0 to {MAX_COORDINATE}"
        ));
    }
    // An icon's grid fits its curves into the box itself.
    if surface.drawing_box.as_ref().is_some_and(|v| !v.is_null()) {
        return Some("path_box cannot be used together with drawing_box".to_string());
    }
    None
}

/// The box of a surface, when it has one that counts.
#[must_use]
pub fn path_box_of(surface: &NodeSurface) -> Option<PathBox> {
    if path_box_error(surface).is_some() {
        return None;
    }
    let map = surface.path_box.as_ref()?.as_object()?;
    Some(PathBox {
        width: map.get("width")?.as_f64()?,
        height: map.get("height")?.as_f64()?,
    })
}

/// The surface with its points as they are drawn in a box of `width` by `height`, without `path_box`.
/// `None` when the surface has none. A side of no length has nothing to stretch.
#[must_use]
#[allow(clippy::cast_possible_truncation)]
pub fn stretched_surface(surface: &NodeSurface, width: f32, height: f32) -> Option<NodeSurface> {
    let from = path_box_of(surface)?;
    // Multiply before dividing, so the box the points were written for gives them back exactly.
    let along = |value: f32, to: f32, from: f64| {
        if from > 0.0 {
            (f64::from(value) * f64::from(to) / from) as f32
        } else {
            value
        }
    };
    let at = |point: &mut Vec2| {
        point.x = along(point.x, width, from.width);
        point.y = along(point.y, height, from.height);
    };
    let mut out = surface.clone();
    out.path_box = None;
    for curve in out.curves.iter_mut().flatten() {
        for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
            at(point);
        }
    }
    if let Some(network) = &mut out.network {
        for vertex in &mut network.vertices {
            vertex.x = along(vertex.x, width, from.width);
            vertex.y = along(vertex.y, height, from.height);
        }
    }
    Some(out)
}

/// A zoomed copy of a layer: the box grows with the points, which keeps the stretch as it was.
#[allow(clippy::cast_possible_truncation)]
pub fn scale_path_box(surface: &mut NodeSurface, scale: f32) {
    let Some(from) = path_box_of(surface) else {
        return;
    };
    let grown = |side: f64| side * f64::from(scale);
    surface.path_box = Some(serde_json::json!({
        "width": grown(from.width),
        "height": grown(from.height),
    }));
}

/// An `f32` as the shortest number that reads back as it, so a written box says what the geometry says.
fn number(value: f32) -> f64 {
    value.to_string().parse().unwrap_or(f64::from(value))
}

fn has_points(surface: &NodeSurface) -> bool {
    surface.curves.as_ref().is_some_and(|c| !c.is_empty())
        || surface
            .network
            .as_ref()
            .is_some_and(|n| !n.vertices.is_empty())
}

fn same_points(before: Option<&NodeSurface>, after: &NodeSurface) -> bool {
    let curves = before.and_then(|s| s.curves.as_deref()).unwrap_or_default();
    curves == after.curves.as_deref().unwrap_or_default()
        && before.and_then(|s| s.network.as_ref()) == after.network.as_ref()
}

/// For a path made before `path_box`: the command that changes its size, size mode or placement writes down
/// the size it had. A command that brings new points says itself what they are written for. `resized` is for a
/// change that leaves the layer's own fields alone, such as a size for one width range.
pub fn hold_path_box(before: &Node, node: &mut Node, resized: bool) {
    let changed = resized
        || before.geometry.width.to_bits() != node.geometry.width.to_bits()
        || before.geometry.height.to_bits() != node.geometry.height.to_bits()
        || before.size_mode != node.size_mode
        || before.placement != node.placement;
    if !changed || node.shape.as_ref().is_some_and(|shape| !shape.is_null()) {
        return;
    }
    let Some(surface) = node.surface.as_mut() else {
        return;
    };
    if surface.path_box.is_some()
        || surface.drawing_box.is_some()
        || !has_points(surface)
        || !same_points(before.surface.as_ref(), surface)
    {
        return;
    }
    let held = before.surface.as_ref().and_then(|s| s.path_box.clone());
    surface.path_box = Some(held.unwrap_or_else(|| {
        serde_json::json!({
            "width": number(before.geometry.width),
            "height": number(before.geometry.height),
        })
    }));
}

pub(crate) fn node_uses_path_box(node: &Node) -> bool {
    node.surface
        .as_ref()
        .and_then(|surface| surface.path_box.as_ref())
        .is_some_and(|value| !value.is_null())
}

/// A component keeps nothing of this feature beside its layers.
pub(crate) fn component_uses_path_box(_component: &Component) -> bool {
    false
}

#[cfg(test)]
mod tests {
    #![allow(clippy::cast_possible_truncation)]
    use super::*;
    use crate::surface::CubicCurve;

    #[test]
    fn points_are_stretched_as_the_shared_cases_say() {
        let cases: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/shape-geometry-cases.json"
        ))
        .unwrap();
        for case in cases["pathBox"]["stretch"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let numbers = |row: &Value| -> Vec<f32> {
                let row = row.as_array().unwrap().iter();
                row.map(|n| n.as_f64().unwrap() as f32).collect()
            };
            let point =
                |row: &[f32], at: usize| serde_json::json!({"x": row[at], "y": row[at + 1]});
            let mut surface = serde_json::json!({"path_box": case["pathBox"]});
            if let Some(curves) = case["curves"].as_array() {
                let curves = curves.iter().enumerate().map(|(i, row)| {
                    let row = numbers(row);
                    serde_json::json!({
                        "id": format!("c{i}"), "p0": point(&row, 0), "c1": point(&row, 2),
                        "c2": point(&row, 4), "p1": point(&row, 6),
                    })
                });
                surface["curves"] = curves.collect();
            } else {
                let vertices = case["vertices"].as_array().unwrap().iter().enumerate();
                let vertices: Vec<Value> = vertices
                    .map(|(i, row)| {
                        let row = numbers(row);
                        serde_json::json!({"id": format!("v{i}"), "x": row[0], "y": row[1]})
                    })
                    .collect();
                surface["network"] =
                    serde_json::json!({"vertices": vertices, "edges": [], "regions": []});
            }
            let surface: NodeSurface = serde_json::from_value(surface).unwrap();
            let side = |key: &str| case[key].as_f64().unwrap() as f32;
            let got = stretched_surface(&surface, side("width"), side("height")).unwrap();
            assert!(got.path_box.is_none(), "{name}");
            let rows: Vec<Vec<f32>> = if let Some(curves) = &got.curves {
                let flat = |c: &CubicCurve| {
                    let points = [c.p0, c.c1, c.c2, c.p1];
                    points.iter().flat_map(|p| [p.x, p.y]).collect()
                };
                curves.iter().map(flat).collect()
            } else {
                let network = got.network.unwrap();
                network.vertices.iter().map(|v| vec![v.x, v.y]).collect()
            };
            let want: Vec<Vec<f32>> = case["want"]
                .as_array()
                .unwrap()
                .iter()
                .map(numbers)
                .collect();
            assert_eq!(rows, want, "{name}");
        }
    }

    #[test]
    fn a_path_box_is_refused_as_the_shared_cases_say() {
        let cases: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/shape-geometry-cases.json"
        ))
        .unwrap();
        for case in cases["pathBox"]["refusals"].as_array().unwrap() {
            let surface: NodeSurface = serde_json::from_value(case["surface"].clone()).unwrap();
            let error = path_box_error(&surface).unwrap_or_default();
            assert!(error.contains("path_box"), "{}: {error}", case["name"]);
        }
    }
}
