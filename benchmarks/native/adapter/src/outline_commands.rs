//! Plans for outlining a stroke and flattening layers: ordinary operations
//! in the TypeScript command shapes plus the list of what goes. The geometry
//! is [`lh_render::surface_outline`] and [`lh_render::flatten`]; this file
//! only reads the document JSON and writes commands. The TypeScript core
//! (`packages/core/src/outline.ts`) builds the same plans from the engine's
//! geometry, and both are tested against the shared cases.

#[cfg(test)]
use lh_core::surface::{CubicCurve, Vec2};
use lh_core::surface::{NodeSurface, StrokeLayer};
use lh_render::flatten::{FlattenError, FlattenPart, flatten_parts};
use lh_render::surface_outline::{OutlineError, outline_stroke};
use serde_json::{Value, json};

/// A plan: operations to apply in one batch (one undo step), and what goes.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub operations: Vec<Value>,
    pub losses: Vec<Value>,
}

impl Plan {
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({ "ok": true, "operations": self.operations, "losses": self.losses })
    }
}

/// Why no plan can be made.
#[derive(Debug, Clone, PartialEq)]
pub enum PlanError {
    NotFound(String),
    Locked(String),
    Hidden(String),
    BooleanOperation,
    NotSiblings,
    Outline(OutlineError),
    Flatten(FlattenError),
}

impl PlanError {
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotFound(_) => "not-found",
            Self::Locked(_) => "locked",
            Self::Hidden(_) => "hidden-layer",
            Self::BooleanOperation => "boolean-operation",
            Self::NotSiblings => "not-siblings",
            Self::Outline(err) => err.code(),
            Self::Flatten(err) => err.code(),
        }
    }
}

impl std::fmt::Display for PlanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound(id) => write!(f, "there is no layer {id}"),
            Self::Locked(id) => write!(f, "layer {id} is locked"),
            Self::Hidden(id) => write!(f, "layer {id} is hidden"),
            Self::BooleanOperation => write!(f, "only a union flattens from its parts"),
            Self::NotSiblings => write!(f, "flatten takes layers with the same parent"),
            Self::Outline(err) => write!(f, "{err}"),
            Self::Flatten(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for PlanError {}

/// Where a layer lives: `(container, position in its node list)`.
type Located = (String, usize);

fn containers(doc: &Value) -> Vec<(String, &Vec<Value>)> {
    let mut out = Vec::new();
    if let Some(pages) = doc
        .get("manifest")
        .and_then(|m| m.get("pages"))
        .and_then(Value::as_array)
    {
        for page in pages {
            if let Some(nodes) = page.get("nodes").and_then(Value::as_array) {
                out.push((
                    format!(
                        "page:{}",
                        id_of(page.get("id").unwrap_or(&Value::Null)).unwrap_or_default()
                    ),
                    nodes,
                ));
            }
        }
    }
    if let Some(components) = doc.get("components").and_then(Value::as_array) {
        for component in components {
            if let Some(nodes) = component.get("nodes").and_then(Value::as_array) {
                out.push((
                    format!(
                        "component:{}",
                        id_of(component.get("id").unwrap_or(&Value::Null)).unwrap_or_default()
                    ),
                    nodes,
                ));
            }
        }
    }
    out
}

fn find(doc: &Value, id: &str) -> Option<Located> {
    for (name, nodes) in containers(doc) {
        if let Some(position) = nodes
            .iter()
            .position(|node| id_of(node.get("id").unwrap_or(&Value::Null)) == Some(id))
        {
            return Some((name, position));
        }
    }
    None
}

fn node_at(doc: &Value, located: &Located) -> Value {
    containers(doc)
        .into_iter()
        .find(|(name, _)| name == &located.0)
        .map(|(_, nodes)| nodes[located.1].clone())
        .unwrap_or(Value::Null)
}

fn is_locked(doc: &Value, located: &Located) -> bool {
    let nodes = containers(doc)
        .into_iter()
        .find(|(name, _)| name == &located.0)
        .map(|(_, nodes)| nodes)
        .map_or(&[][..], |nodes| &nodes[..]);
    let mut current = &nodes[located.1];
    loop {
        if current.get("locked").and_then(Value::as_bool) == Some(true) {
            return true;
        }
        let Some(parent) = parent_id_of(current) else {
            return false;
        };
        let Some(parent) = nodes
            .iter()
            .find(|node| id_of(node.get("id").unwrap_or(&Value::Null)) == Some(parent))
        else {
            return false;
        };
        current = parent;
    }
}

/// An id as written: a string, or the TypeScript `{"value": ...}` object.
fn id_of(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value.get("value").and_then(Value::as_str))
}

fn parent_id_of(node: &Value) -> Option<&str> {
    node.get("parent_id").and_then(id_of)
}

fn children_of(node: &Value) -> Vec<String> {
    node.get("children")
        .and_then(Value::as_array)
        .map(|children| {
            children
                .iter()
                .filter_map(id_of)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// A fresh id for the outline layer: derived from the source layer and made
/// unique against every id in the document. Deterministic, so the WASM build
/// needs no randomness.
fn fresh_id(doc: &Value, node_id: &str) -> String {
    let taken: Vec<String> = containers(doc)
        .into_iter()
        .flat_map(|(_, nodes)| {
            nodes.iter().filter_map(|node| {
                id_of(node.get("id").unwrap_or(&Value::Null)).map(str::to_string)
            })
        })
        .collect();
    let mut n = 0;
    loop {
        let candidate = if n == 0 {
            format!("{node_id}-outline")
        } else {
            format!("{node_id}-outline-{n}")
        };
        if !taken.contains(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

/// An id in the TypeScript command shape.
fn id_json(id: &str) -> Value {
    json!({ "value": id })
}

fn loss(kind: &str, name: &str, what: &str) -> Value {
    json!({ "kind": kind, "name": name, "what": what })
}

fn name_of(node: &Value) -> &str {
    node.get("name").and_then(Value::as_str).unwrap_or("")
}

fn private_role(node: &Value) -> Option<&str> {
    match node.get("semantic_role").and_then(Value::as_str) {
        Some("private") | Some("confidential") => node.get("semantic_role").and_then(Value::as_str),
        _ => None,
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

fn number(value: &Value, key: &str) -> Option<f32> {
    value.get(key).and_then(Value::as_f64).map(|n| n as f32)
}

/// The strokes of a surface, read with the serde types of `lh_core` so no
/// field is lost on the way in. A stroke that does not parse is skipped.
fn parse_strokes(value: &Value) -> Vec<StrokeLayer> {
    value
        .get("strokes")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|stroke| serde_json::from_value(stroke.clone()).ok())
                .collect()
        })
        .unwrap_or_default()
}

/// The geometry a plan reads from a node: curves, network and strokes only,
/// which is all the engine's geometry functions take.
fn geometry_surface(node: &Value) -> NodeSurface {
    let surface = node.get("surface").cloned().unwrap_or(Value::Null);
    NodeSurface {
        curves: surface
            .get("curves")
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok()),
        network: surface
            .get("network")
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok()),
        strokes: {
            let strokes = parse_strokes(&surface);
            (!strokes.is_empty()).then_some(strokes)
        },
        corners: surface
            .get("corners")
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok()),
        path_open: surface.get("path_open").and_then(Value::as_bool),
        path_box: surface.get("path_box").cloned().filter(|v| !v.is_null()),
        fill_rule: surface.get("fill_rule").cloned().filter(|v| !v.is_null()),
        boolean_op: surface
            .get("boolean")
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok()),
        ..Default::default()
    }
}

fn geometry_of(node: &Value) -> (f32, f32) {
    (
        number(node.get("geometry").unwrap_or(&Value::Null), "width").unwrap_or(0.0),
        number(node.get("geometry").unwrap_or(&Value::Null), "height").unwrap_or(0.0),
    )
}

fn paint_solid_alpha(paint: &Value) -> Option<f64> {
    if paint.get("kind").and_then(Value::as_str) == Some("solid") {
        return Some(number(paint, "a").unwrap_or(0.0) as f64);
    }
    paint
        .get("solid")
        .map(|solid| number(solid, "a").unwrap_or(0.0) as f64)
}

fn style_record<'a>(doc: &'a Value, id: &str, kind: &str) -> Option<&'a Value> {
    doc.get("styles")
        .and_then(Value::as_array)?
        .iter()
        .find(|style| {
            text(style, "id").as_deref() == Some(id) && text(style, "kind").as_deref() == Some(kind)
        })
}

/// The layer as its saved styles make it look. The stored layer is not changed.
fn with_styles(doc: &Value, node: &Value) -> Value {
    let appearance = text(node, "style").and_then(|id| style_record(doc, &id, "appearance"));
    let effects = text(node, "effect_style").and_then(|id| style_record(doc, &id, "effects"));
    if appearance.is_none() && effects.is_none() {
        return node.clone();
    }
    let mut out = node.clone();
    let mut surface = out.get("surface").cloned().unwrap_or_else(|| json!({}));
    if !surface.is_object() {
        surface = json!({});
    }
    if let Some(style) = appearance {
        for key in ["fills", "strokes", "shadows", "blur", "more_blur"] {
            match style.get(key).filter(|v| !v.is_null()) {
                Some(value) => surface[key] = value.clone(),
                None => {
                    surface.as_object_mut().unwrap().remove(key);
                }
            }
        }
        let kind = node.get("kind").and_then(Value::as_str).unwrap_or_default();
        if let Some(corners) = style.get("corners").filter(|v| !v.is_null())
            && kind != "text"
            && kind != "ellipse"
        {
            surface["corners"] = corners.clone();
        }
        if kind != "image" && kind != "text" {
            out["paint"] = json!("none");
        }
    }
    if let Some(style) = effects {
        for key in ["shadows", "blur", "more_blur"] {
            match style.get(key).filter(|v| !v.is_null()) {
                Some(value) => surface[key] = value.clone(),
                None => {
                    surface.as_object_mut().unwrap().remove(key);
                }
            }
        }
    }
    out["surface"] = surface;
    out
}

fn list_style_losses(node: &Value, losses: &mut Vec<Value>) {
    if let Some(id) = text(node, "style") {
        losses.push(loss("style", name_of(node), &id));
    }
}

fn has_fill(node: &Value) -> bool {
    if paint_solid_alpha(node.get("paint").unwrap_or(&Value::Null)).is_some_and(|a| a > 0.0) {
        return true;
    }
    node.get("surface")
        .and_then(|s| s.get("fills"))
        .and_then(Value::as_array)
        .is_some_and(|fills| {
            fills.iter().any(|fill| {
                fill.get("visible").and_then(Value::as_bool).unwrap_or(true)
                    && fill.get("opacity").and_then(Value::as_f64).unwrap_or(1.0) > 0.0
                    && paint_has_ink(fill.get("paint").unwrap_or(&Value::Null))
            })
        })
}

/// Whether a fill paint puts ink: any solid colour, any gradient stop, or an
/// image that is not broken.
fn paint_has_ink(paint: &Value) -> bool {
    match paint.get("kind").and_then(Value::as_str) {
        Some("solid") => {
            number(paint.get("color").unwrap_or(&Value::Null), "a").unwrap_or(0.0) > 0.0
        }
        Some("gradient") => paint
            .get("gradient")
            .and_then(|g| g.get("stops"))
            .and_then(Value::as_array)
            .is_some_and(|stops| {
                stops.iter().any(|stop| {
                    number(stop.get("color").unwrap_or(&Value::Null), "a").unwrap_or(0.0) > 0.0
                })
            }),
        Some("image") => paint.get("status").and_then(Value::as_str) != Some("broken"),
        _ => false,
    }
}

/// The fill layer for an outlined stroke: its paint when the stroke had one,
/// its colour otherwise. A stroke paint is spread over the box grown by half
/// the thickness and a fill over the box itself, so a gradient is re-aimed
/// from the grown box to the drawn box; the engine refuses the paints that
/// cannot be re-aimed.
fn fill_layer_json(
    result: &lh_render::surface_outline::OutlineResult,
    width: f32,
    height: f32,
) -> Value {
    let paint = match &result.paint {
        Some(paint) => {
            let mut paint = serde_json::to_value(paint).unwrap();
            let half = result.stroke.thickness / 2.0;
            let remap = |value: f32, size: f32| (value * (size + 2.0 * half) - half) / size;
            if paint.get("kind").and_then(Value::as_str) == Some("gradient")
                && let Some(gradient) = paint.get_mut("gradient").and_then(Value::as_object_mut)
            {
                match gradient.get("kind").and_then(Value::as_str) {
                    Some("linear") => {
                        for (key, size) in
                            [("x0", width), ("x1", width), ("y0", height), ("y1", height)]
                        {
                            if let Some(Value::Number(number)) = gradient.get_mut(key)
                                && let Some(value) = number.as_f64()
                            {
                                *number = serde_json::Number::from_f64(f64::from(remap(
                                    value as f32,
                                    size,
                                )))
                                .unwrap_or_else(|| serde_json::Number::from(0));
                            }
                        }
                    }
                    Some("radial") | Some("angular") => {
                        for (key, size) in [("cx", width), ("cy", height)] {
                            if let Some(Value::Number(number)) = gradient.get_mut(key)
                                && let Some(value) = number.as_f64()
                            {
                                *number = serde_json::Number::from_f64(f64::from(remap(
                                    value as f32,
                                    size,
                                )))
                                .unwrap_or_else(|| serde_json::Number::from(0));
                            }
                        }
                        if let Some(Value::Number(number)) = gradient.get_mut("r")
                            && let Some(value) = number.as_f64()
                        {
                            *number = serde_json::Number::from_f64(f64::from(
                                value as f32 * (width + 2.0 * half) / width,
                            ))
                            .unwrap_or_else(|| serde_json::Number::from(0));
                        }
                    }
                    _ => {}
                }
            }
            paint
        }
        None => {
            let mut paint = json!({ "kind": "solid", "color": result.stroke.color });
            if let Some(token) = &result.stroke.color_token {
                paint["color_token"] = json!(token);
            }
            if let Some(opacity) = result.stroke.color_opacity {
                paint["color_opacity"] = json!(opacity);
            }
            paint
        }
    };
    json!({
        "id": "fill-outline", "visible": true, "opacity": 1.0, "blend": "normal",
        "paint": paint,
    })
}

/// Outline the first visible stroke of `node_id`, as a plan.
pub fn outline_stroke_plan(doc: &Value, node_id: &str) -> Result<Plan, PlanError> {
    let Some(located) = find(doc, node_id) else {
        return Err(PlanError::NotFound(node_id.to_string()));
    };
    if is_locked(doc, &located) {
        return Err(PlanError::Locked(node_id.to_string()));
    }
    let stored = node_at(doc, &located);
    let node = with_styles(doc, &stored);
    let (_, _, width, height) =
        drawn_box(&layout_drawn_boxes(doc).unwrap_or_default(), node_id, &node);
    let mut surface = geometry_surface(&node);
    if surface.curves.is_none() && surface.network.is_none() {
        let kind = node.get("kind").and_then(Value::as_str).unwrap_or_default();
        if !node.get("shape").is_none_or(Value::is_null) {
            let shaped = lh_core::shapes::shape_surface(
                node.get("shape").unwrap_or(&Value::Null),
                Some(&surface),
                width,
                height,
            );
            surface = shaped;
        } else {
            surface.curves = Some(match kind {
                "rect" => {
                    lh_render::surface_outline::box_curves(surface.corners.as_ref(), width, height)
                }
                "ellipse" => lh_render::surface_outline::ellipse_curves(width, height),
                _ => Vec::new(),
            });
        }
    }
    let result = outline_stroke(&surface, width, height).map_err(PlanError::Outline)?;
    outline_plan_from_geometry(doc, node_id, result)
}

/// Move an old `token_bindings` stroke link to the new fill, and drop the
/// width link. A stroke now carries `color_token` and `color_opacity` on the
/// stroke itself; those travel with the fill in `fill_layer_json`. This still
/// moves any leftover `stroke` binding to `fill` and lists a `stroke_width`
/// binding as going. Returns the bindings to write, or `None` when nothing
/// had to change.
fn move_stroke_bindings(
    node: &Value,
    is_new_layer: bool,
    losses: &mut Vec<Value>,
) -> Option<Value> {
    let Some(bindings) = node.get("token_bindings").and_then(Value::as_object) else {
        return None;
    };
    let stroke = bindings.get("stroke").filter(|v| !v.is_null());
    let width = bindings.get("stroke_width").filter(|v| !v.is_null());
    if stroke.is_none() && width.is_none() && !is_new_layer {
        return None;
    }
    let mut out: serde_json::Map<String, Value> = bindings.clone();
    out.remove("stroke");
    if let Some(width_value) = width {
        let _ = width_value;
        out.remove("stroke_width");
        losses.push(loss("token", name_of(node), "stroke_width"));
    }
    if is_new_layer {
        // The fill link belongs to the original fill, not to the outline.
        out.remove("fill");
    }
    if let Some(stroke_value) = stroke {
        out.insert("fill".to_string(), stroke_value.clone());
    }
    if out.is_empty() {
        Some(Value::Null)
    } else {
        Some(Value::Object(out))
    }
}

/// Whether a surface still has a visible stroke beside the outlined one.
fn has_other_visible_stroke(node: &Value, stroke_id: &str) -> bool {
    parse_strokes(node.get("surface").unwrap_or(&Value::Null))
        .into_iter()
        .any(|stroke| stroke.id != stroke_id && stroke.visible && stroke.thickness > 0.0)
}

/// The outline plan from a computed outline, without touching the engine.
pub fn outline_plan_from_geometry(
    doc: &Value,
    node_id: &str,
    result: lh_render::surface_outline::OutlineResult,
) -> Result<Plan, PlanError> {
    let Some(located) = find(doc, node_id) else {
        return Err(PlanError::NotFound(node_id.to_string()));
    };
    if is_locked(doc, &located) {
        return Err(PlanError::Locked(node_id.to_string()));
    }
    let stored = node_at(doc, &located);
    let node = with_styles(doc, &stored);
    let mut losses = vec![loss("stroke", name_of(&node), &result.stroke_id)];
    list_style_losses(&stored, &mut losses);
    if result.stroke.width_token.is_some() {
        losses.push(loss("token", name_of(&node), "width_token"));
    }
    // The strokes that stay, as untouched JSON: only the outlined stroke goes.
    let mut patch_surface = node.get("surface").cloned().unwrap_or_else(|| json!({}));
    if !patch_surface.is_object() {
        patch_surface = json!({});
    }
    match patch_surface
        .get_mut("strokes")
        .and_then(Value::as_array_mut)
    {
        Some(strokes) => {
            strokes
                .retain(|stroke| text(stroke, "id").as_deref() != Some(result.stroke_id.as_str()));
            if strokes.is_empty() {
                patch_surface.as_object_mut().unwrap().remove("strokes");
            }
        }
        None => {}
    }
    let boxes = layout_drawn_boxes(doc).unwrap_or_default();
    let (dx, dy, dw, dh) = drawn_box(&boxes, node_id, &node);
    if has_fill(&node) || has_other_visible_stroke(&node, &result.stroke_id) {
        let new_id = fresh_id(doc, node_id);
        let mut created =
            build_outline_layer(doc, &boxes, &node, &new_id, &result, (dx, dy, dw, dh));
        if let Some(bindings) = move_stroke_bindings(&node, true, &mut losses) {
            if bindings.is_null() {
                created.as_object_mut().unwrap().remove("token_bindings");
            } else {
                created["token_bindings"] = bindings;
            }
        }
        let sibling_index = sibling_position(doc, &located, node_id);
        let mut original_patch = json!({ "surface": patch_surface });
        if text(&stored, "style").is_some() {
            original_patch["style"] = Value::Null;
        }
        let operations = vec![
            json!({ "kind": "CreateNode", "node": created }),
            json!({ "kind": "MoveNode", "id": id_json(&new_id), "parent_id": node.get("parent_id").cloned().unwrap_or(Value::Null), "index": sibling_index + 1 }),
            json!({ "kind": "UpdateNode", "id": id_json(node_id), "patch": original_patch }),
        ];
        return Ok(Plan { operations, losses });
    }
    // In place: the fills go, hidden ones included, and stand in the list.
    for fill in node
        .get("surface")
        .and_then(|s| s.get("fills"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        losses.push(loss(
            "fill",
            name_of(&node),
            text(fill, "id").as_deref().unwrap_or_default(),
        ));
    }
    patch_surface["curves"] = serde_json::to_value(&result.curves).unwrap();
    patch_surface.as_object_mut().unwrap().remove("network");
    patch_surface.as_object_mut().unwrap().remove("path_box");
    patch_surface.as_object_mut().unwrap().remove("path_open");
    patch_surface["fills"] = json!([fill_layer_json(&result, dw, dh)]);
    patch_surface["fill_rule"] = json!("nonzero");
    let mut patch = serde_json::Map::new();
    patch.insert("surface".into(), patch_surface);
    if node.get("shape").is_some_and(|shape| !shape.is_null()) {
        patch.insert("shape".into(), Value::Null);
    }
    if text(&stored, "style").is_some() {
        patch.insert("style".into(), Value::Null);
    }
    if let Some(bindings) = move_stroke_bindings(&node, false, &mut losses) {
        patch.insert("token_bindings".into(), bindings);
    }
    if (dw, dh) != (geometry_of(&node).0, geometry_of(&node).1) {
        // The outline was made for the drawn box; keep the stored geometry
        // honest so a fixed or hug box draws at that size again.
        let mut geometry = node.get("geometry").cloned().unwrap_or_else(|| json!({}));
        if geometry.is_object() {
            geometry["width"] = json!(dw);
            geometry["height"] = json!(dh);
            patch.insert("geometry".into(), geometry);
        }
    }
    Ok(Plan {
        operations: vec![
            json!({ "kind": "UpdateNode", "id": id_json(node_id), "patch": Value::Object(patch) }),
        ],
        losses,
    })
}

/// The new layer for an outline, built from nothing: place, size and rotation
/// of the drawn box, parent, visibility, opacity and blend; a private source
/// stays private. A `shape` is refused beside curves, so it does not travel.
fn build_outline_layer(
    doc: &Value,
    boxes: &DrawnBoxes,
    node: &Value,
    new_id: &str,
    result: &lh_render::surface_outline::OutlineResult,
    drawn: (f32, f32, f32, f32),
) -> Value {
    let (dx, dy, dw, dh) = drawn;
    let geometry = node.get("geometry").cloned().unwrap_or_else(|| json!({}));
    let mut created = json!({
        "id": id_json(new_id),
        "kind": "rect",
        "name": format!("{} outline", name_of(node)),
        "parent_id": node.get("parent_id").cloned().unwrap_or(Value::Null),
        "children": [],
        "visible": node.get("visible").cloned().unwrap_or(Value::Bool(true)),
        "locked": false,
        "geometry": {
            "x": dx, "y": dy, "width": dw, "height": dh,
            "rotation": geometry.get("rotation").cloned().unwrap_or(Value::from(0.0)),
        },
        "layout": { "kind": "none" },
        "size_mode": ["fixed", "fixed"],
        "min": node.get("min").cloned().unwrap_or_else(|| json!([0, 0])),
        "max": node.get("max").cloned().unwrap_or_else(|| json!([1000, 1000])),
        "paint": { "kind": "none" },
        "asset_ref": Value::Null,
        "component_ref": Value::Null,
        "overrides": {},
        "semantic_role": node.get("semantic_role").cloned().unwrap_or(Value::Null),
    });
    if let Some(variant) = node.get("variant").filter(|v| !v.is_null()) {
        created["variant"] = variant.clone();
    }
    if let Some(opacity) = node.get("opacity").filter(|v| !v.is_null()) {
        created["opacity"] = opacity.clone();
    }
    if let Some(modes) = node
        .get("modes")
        .filter(|v| v.as_object().is_some_and(|m| !m.is_empty()))
    {
        created["modes"] = modes.clone();
    }
    let mut surface = json!({
        "curves": result.curves,
        "fills": [fill_layer_json(result, dw, dh)],
        "fill_rule": "nonzero",
    });
    if let Some(blend) = node
        .get("surface")
        .and_then(|s| s.get("blend"))
        .filter(|v| !v.is_null())
    {
        surface["blend"] = blend.clone();
    }
    created["surface"] = surface;
    // Inside an auto-layout parent the new layer must not take a place in
    // the row: pin it freely at the drawn place, relative to the parent.
    if let Some(parent) = parent_node(doc, node)
        && layout_body(parent).is_some()
        && node.get("placement").is_none_or(Value::is_null)
    {
        let (px, py) = drawn_parent_origin(doc, boxes, node);
        created["geometry"]["x"] = json!(dx - px);
        created["geometry"]["y"] = json!(dy - py);
        created["placement"] = json!({
            "x": { "kind": "start", "offset": dx - px },
            "y": { "kind": "start", "offset": dy - py },
        });
    }
    created
}

/// The parent node of `node`, wherever it stands in the document.
fn parent_node<'a>(doc: &'a Value, node: &'a Value) -> Option<&'a Value> {
    let parent_id = parent_id_of(node)?;
    containers(doc)
        .into_iter()
        .flat_map(|(_, nodes)| nodes.iter())
        .find(|candidate| id_of(candidate.get("id").unwrap_or(&Value::Null)) == Some(parent_id))
}

/// The layout body of a node: `(kind, body)` for a row, column, wrap or grid,
/// in either wire shape (`{"kind": "row", ...}` or `{"row": {...}}`).
fn layout_body(node: &Value) -> Option<(&'static str, &Value)> {
    let layout = node.get("layout")?;
    if let Some(kind) = layout.get("kind").and_then(Value::as_str) {
        return ["row", "column", "wrap", "grid"]
            .into_iter()
            .find(|k| *k == kind)
            .map(|k| (k, layout));
    }
    ["row", "column", "wrap", "grid"]
        .into_iter()
        .find_map(|k| layout.get(k).map(|body| (k, body)))
}

/// Where [`with_file_form`] keeps the second form of a document.
const FILE_FORM: &str = "$file";

/// A document as the interface holds it, with the same document as a file
/// holds it beside it. The plans answer in the interface's form; the layout
/// parses only the file's, so without it a layer is taken at its stored size.
pub fn with_file_form(mut doc: Value, file: Option<Value>) -> Value {
    if let (Some(file), Some(map)) = (file, doc.as_object_mut()) {
        map.insert(FILE_FORM.to_string(), file);
    }
    doc
}

/// The boxes the engine's layout resolves for `doc`, by layer id: the same
/// computation that draws the page, so Fill, Hug, wrap, grid spans and cells,
/// nested containers, placement anchors and width overrides all stand as
/// drawn. `None` when the document does not parse as a typed document; the
/// caller then keeps the stored geometry, which is what a layer outside any
/// layout is drawn at. An outline request carries no viewport, so a Fill
/// root takes the width of the widest authored root; Fixed roots keep their
/// own size whatever the engine is given.
/// The typed document, with the two paint spellings a hand-built document may
/// carry normalised to the one the parser takes. Only a node's own paint is
/// touched; layout reads nothing from it.
fn typed_document(doc: &Value) -> Option<lh_core::Document> {
    if let Some(file) = doc.get(FILE_FORM) {
        return lh_core::from_json(&file.to_string()).ok();
    }
    let mut doc = doc.clone();
    let normalise = |nodes: Option<&mut Vec<Value>>| {
        for node in nodes.into_iter().flatten() {
            if let Some(layout) = node.get_mut("layout")
                && let Value::Object(map) = layout
                && let Some(kind) = map.get("kind").and_then(Value::as_str).map(str::to_string)
            {
                *layout = match kind.as_str() {
                    "none" => Value::String("none".to_string()),
                    "row" | "column" | "wrap" | "grid" => {
                        let mut body = map.clone();
                        body.remove("kind");
                        json!({ (kind): body })
                    }
                    _ => layout.clone(),
                };
            }
            if let Some(paint) = node.get_mut("paint")
                && let Value::Object(map) = paint
                && let Some(kind) = map.get("kind").and_then(Value::as_str).map(str::to_string)
            {
                *paint = match kind.as_str() {
                    "none" => Value::String("none".to_string()),
                    "solid" => {
                        let colour = map.get("color").cloned().unwrap_or_else(|| {
                            json!({ "r": map.get("r").cloned().unwrap_or(Value::from(0)),
                                    "g": map.get("g").cloned().unwrap_or(Value::from(0)),
                                    "b": map.get("b").cloned().unwrap_or(Value::from(0)),
                                    "a": map.get("a").cloned().unwrap_or(Value::from(255)) })
                        });
                        json!({ "solid": colour })
                    }
                    _ => paint.clone(),
                };
            }
        }
    };
    if let Some(pages) = doc
        .get_mut("manifest")
        .and_then(|m| m.get_mut("pages"))
        .and_then(Value::as_array_mut)
    {
        for page in pages {
            normalise(page.get_mut("nodes").and_then(Value::as_array_mut));
        }
    }
    if let Some(components) = doc.get_mut("components").and_then(Value::as_array_mut) {
        for component in components {
            normalise(component.get_mut("nodes").and_then(Value::as_array_mut));
        }
    }
    let text = serde_json::to_string(&doc).ok()?;
    lh_core::from_json(&text).ok()
}

type DrawnBoxes = std::collections::HashMap<String, (f32, f32, f32, f32)>;

fn layout_drawn_boxes(doc: &Value) -> Option<DrawnBoxes> {
    let stored = typed_document(doc)?;
    let bound = lh_core::with_bound_values(&stored);
    let document: &lh_core::Document = &bound;
    let roots: Vec<lh_core::Id> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.ordered_root_ids.iter().cloned())
        .collect();
    if roots.is_empty() {
        return None;
    }
    // The layout engine unwraps every root and child it is given; a document
    // that names a layer without carrying it falls back to stored geometry.
    for page in &document.manifest.pages {
        let ids: std::collections::HashSet<&str> =
            page.nodes.iter().map(|node| node.id.as_str()).collect();
        if page
            .ordered_root_ids
            .iter()
            .any(|root| !ids.contains(root.as_str()))
            || page.nodes.iter().any(|node| {
                node.children
                    .iter()
                    .any(|child| !ids.contains(child.as_str()))
            })
        {
            return None;
        }
    }
    let root_size = |axis: usize| -> f32 {
        document
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .filter(|node| roots.contains(&node.id))
            .map(|node| {
                if axis == 0 {
                    node.geometry.width
                } else {
                    node.geometry.height
                }
            })
            .fold(0.0f32, f32::max)
    };
    let width = root_size(0);
    if width <= 0.0 {
        return None;
    }
    let height = root_size(1).max(1.0);
    let theme = lh_core::effective_artwork_theme(document);
    let mut engine = lh_layout::LayoutEngine::new(width, height);
    engine.set_breakpoints(&document.manifest.breakpoints);
    for page in &document.manifest.pages {
        for node in &page.nodes {
            let mut input = node.clone();
            input.layout = lh_core::resolve_node_layout(document, node, theme);
            engine.add_node(&input, node.parent_id.clone());
        }
    }
    let mut cache = lh_text::TextCache::new(64);
    let layout = lh_layout::run_layout_cached(
        &mut engine,
        &roots,
        None,
        &lh_text::FontCatalog::new(),
        &mut cache,
    );
    Some(
        layout
            .nodes
            .into_iter()
            .map(|(id, resolved)| {
                (
                    id.as_str().to_string(),
                    (
                        resolved.box_.x,
                        resolved.box_.y,
                        resolved.box_.width,
                        resolved.box_.height,
                    ),
                )
            })
            .collect(),
    )
}

/// The box a layer is drawn in, from the engine's layout of the whole
/// document. Falls back to the stored geometry only when the document does
/// not parse or the layer stands outside every root's tree.
fn drawn_box(boxes: &DrawnBoxes, node_id: &str, node: &Value) -> (f32, f32, f32, f32) {
    let geometry = node.get("geometry").unwrap_or(&Value::Null);
    let stored = (
        number(geometry, "x").unwrap_or(0.0),
        number(geometry, "y").unwrap_or(0.0),
        number(geometry, "width").unwrap_or(0.0),
        number(geometry, "height").unwrap_or(0.0),
    );
    boxes.get(node_id).copied().unwrap_or(stored)
}

/// The place of a layer's parent on the page, as drawn: a layer's own place
/// is counted from it. A page and a component have their origin at zero.
fn drawn_parent_origin(doc: &Value, boxes: &DrawnBoxes, node: &Value) -> (f32, f32) {
    match parent_node(doc, node) {
        Some(parent) => {
            let id = id_of(parent.get("id").unwrap_or(&Value::Null)).unwrap_or_default();
            if boxes.contains_key(id) {
                let (x, y, _, _) = drawn_box(boxes, id, parent);
                (x, y)
            } else {
                (0.0, 0.0)
            }
        }
        None => (0.0, 0.0),
    }
}

fn sibling_position(doc: &Value, located: &Located, node_id: &str) -> usize {
    let node = node_at(doc, located);
    if let Some(parent_id) = parent_id_of(&node)
        && let Some(parent) = containers(doc)
            .into_iter()
            .flat_map(|(_, nodes)| nodes.iter())
            .find(|candidate| id_of(candidate.get("id").unwrap_or(&Value::Null)) == Some(parent_id))
        && let Some(position) = children_of(parent).iter().position(|id| id == node_id)
    {
        return position;
    }
    if let Some(page_id) = located.0.strip_prefix("page:")
        && let Some(pages) = doc
            .get("manifest")
            .and_then(|m| m.get("pages"))
            .and_then(Value::as_array)
        && let Some(page) = pages
            .iter()
            .find(|page| id_of(page.get("id").unwrap_or(&Value::Null)) == Some(page_id))
        && let Some(position) = page
            .get("ordered_root_ids")
            .and_then(Value::as_array)
            .and_then(|roots| roots.iter().position(|id| id_of(id) == Some(node_id)))
    {
        return position;
    }
    if located.0.starts_with("component:") {
        // A component has no ordered root list; the nodes array is the order.
        return located.1;
    }
    0
}

/// The rank of a node among its siblings: the place a stacking reads.
/// Parent children first, then the page's ordered roots, then the
/// container's nodes array.
fn sibling_rank(doc: &Value, located: &Located, node_id: &str) -> usize {
    sibling_position(doc, located, node_id)
}

fn dropped_losses(doc: &Value, node: &Value, keeper: &Value, losses: &mut Vec<Value>) {
    let name = name_of(node);
    losses.push(loss(
        "layer",
        name,
        id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default(),
    ));
    if let Some(kind) = node
        .get("paint")
        .and_then(|paint| paint.get("kind"))
        .and_then(Value::as_str)
        && kind != "none"
    {
        losses.push(loss("fill", name, "paint"));
    }
    if node
        .get("opacity")
        .and_then(Value::as_f64)
        .is_some_and(|opacity| (opacity - 1.0).abs() > 1.0e-6)
    {
        losses.push(loss("opacity", name, "opacity"));
    }
    if let Some(surface) = node.get("surface") {
        for fill in surface
            .get("fills")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            losses.push(loss(
                "fill",
                name,
                text(fill, "id").as_deref().unwrap_or_default(),
            ));
        }
        for stroke in surface
            .get("strokes")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            losses.push(loss(
                "stroke",
                name,
                text(stroke, "id").as_deref().unwrap_or_default(),
            ));
        }
    }
    let effects_of = |candidate: &Value| -> Vec<&str> {
        let surface = candidate.get("surface");
        let mut effects = Vec::new();
        if surface
            .and_then(|s| s.get("shadows"))
            .and_then(Value::as_array)
            .is_some_and(|v| !v.is_empty())
        {
            effects.push("shadows");
        }
        if surface
            .and_then(|s| s.get("blur"))
            .is_some_and(|v| !v.is_null())
        {
            effects.push("blur");
        }
        if surface
            .and_then(|s| s.get("more_blur"))
            .is_some_and(|v| !v.is_null())
        {
            effects.push("more_blur");
        }
        if surface.and_then(|s| s.get("blend")).and_then(Value::as_str) == Some("multiply") {
            effects.push("blend");
        }
        effects
    };
    for effect in effects_of(node) {
        if !effects_of(keeper).contains(&effect) {
            losses.push(loss("effects", name, effect));
        }
    }
    if let Some(bindings) = node.get("token_bindings").and_then(Value::as_object) {
        for (property, token) in bindings {
            if !token.is_null() {
                losses.push(loss("token", name, property));
            }
        }
    }
    list_style_losses(node, losses);
    if let Some(id) = text(node, "effect_style") {
        losses.push(loss("style", name, &id));
    }
    if let Some(overrides) = node.get("overrides").and_then(Value::as_object) {
        for key in overrides.keys() {
            losses.push(loss("override", name, key));
        }
    }
    if let Some(variant) = node.get("variant").and_then(Value::as_object) {
        for key in variant.keys() {
            losses.push(loss("variant", name, key));
        }
    }
    for page in doc
        .get("manifest")
        .and_then(|m| m.get("pages"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for link in page
            .get("prototype")
            .and_then(|p| p.get("links"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if id_of(link.get("source_node_id").unwrap_or(&Value::Null))
                == id_of(node.get("id").unwrap_or(&Value::Null))
            {
                losses.push(loss(
                    "prototype-link",
                    name,
                    text(link, "id").as_deref().unwrap_or_default(),
                ));
            }
        }
    }
    for (_, nodes) in containers(doc) {
        for other in nodes {
            if other.get("component_ref").is_some_and(|v| !v.is_null())
                && other
                    .get("overrides")
                    .and_then(Value::as_object)
                    .is_some_and(|overrides| {
                        overrides.contains_key(
                            id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default(),
                        )
                    })
            {
                losses.push(loss(
                    "override",
                    name_of(other),
                    id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default(),
                ));
            }
        }
    }
}

/// Flatten `layer_ids`, keeping the bottommost, as a plan. A single layer
/// that is a union is flattened from its parts, which then go.
pub fn flatten_plan(doc: &Value, layer_ids: &[&str]) -> Result<Plan, PlanError> {
    if layer_ids.is_empty() {
        return Err(PlanError::NotFound(String::new()));
    }
    let mut located: Vec<Located> = Vec::new();
    for id in layer_ids {
        let Some(entry) = find(doc, id) else {
            return Err(PlanError::NotFound((*id).to_string()));
        };
        located.push(entry);
    }
    let first = &located[0];
    if located.iter().any(|entry| entry.0 != first.0) {
        return Err(PlanError::NotSiblings);
    }
    let mut nodes: Vec<Value> = located
        .iter()
        .map(|entry| with_styles(doc, &node_at(doc, entry)))
        .collect();
    for (entry, id) in located.iter().zip(layer_ids) {
        if is_locked(doc, entry) {
            return Err(PlanError::Locked((*id).to_string()));
        }
        if node_at(doc, entry).get("visible").and_then(Value::as_bool) == Some(false) {
            return Err(PlanError::Hidden((*id).to_string()));
        }
    }
    let parent = nodes[0].get("parent_id").cloned();
    if nodes
        .iter()
        .any(|node| node.get("parent_id").cloned() != parent)
    {
        return Err(PlanError::NotSiblings);
    }
    // A lone union flattens from its parts: the arguments become the layers,
    // and only the union keeps its place. A nested operation refuses.
    let mut part_ids: Vec<String> = Vec::new();
    if nodes.len() == 1
        && let Some(boolean) = nodes[0]
            .get("surface")
            .and_then(|surface| surface.get("boolean"))
    {
        if boolean.get("op").and_then(Value::as_str) != Some("union") {
            return Err(PlanError::BooleanOperation);
        }
        for argument in boolean
            .get("argument_ids")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(argument_id) = argument.as_str() else {
                return Err(PlanError::BooleanOperation);
            };
            let Some(argument_entry) = find(doc, argument_id) else {
                return Err(PlanError::NotFound(argument_id.to_string()));
            };
            if node_at(doc, &argument_entry)
                .get("surface")
                .and_then(|surface| surface.get("boolean"))
                .is_some()
            {
                return Err(PlanError::BooleanOperation);
            }
            part_ids.push(argument_id.to_string());
        }
        if part_ids.is_empty() {
            return Err(PlanError::BooleanOperation);
        }
    }
    let union_keeper = if part_ids.is_empty() {
        None
    } else {
        Some(nodes[0].clone())
    };
    if !part_ids.is_empty() {
        let mut expanded = Vec::new();
        for argument_id in &part_ids {
            let entry = find(doc, argument_id).unwrap();
            if is_locked(doc, &entry) {
                return Err(PlanError::Locked(argument_id.clone()));
            }
            if node_at(doc, &entry).get("visible").and_then(Value::as_bool) == Some(false) {
                return Err(PlanError::Hidden(argument_id.clone()));
            }
            expanded.push(with_styles(doc, &node_at(doc, &entry)));
        }
        nodes = expanded;
    }
    // Bottommost first: the keeper is the last layer of the stacking.
    let mut order: Vec<usize> = (0..nodes.len()).collect();
    order.sort_by_key(|&index| {
        let node = &nodes[index];
        let id = id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default();
        let located = find(doc, &id).unwrap_or((String::new(), index));
        sibling_rank(doc, &located, &id)
    });
    nodes = order
        .into_iter()
        .map(|index| nodes[index].clone())
        .collect();
    let keeper_id = id_of(nodes[0].get("id").unwrap_or(&Value::Null))
        .unwrap_or_default()
        .to_string();
    // The parts as they are drawn, counted from the parent of the result: a
    // layer in a row or with Fill seldom stands where its file puts it.
    let boxes = layout_drawn_boxes(doc).unwrap_or_default();
    let (mut ox, mut oy) = match &union_keeper {
        Some(union) => drawn_parent_origin(doc, &boxes, union),
        None => drawn_parent_origin(doc, &boxes, &nodes[0]),
    };
    if boxes.is_empty()
        && let Some(union) = &union_keeper
    {
        // Without a layout the parts are counted from the union as stored.
        let geometry = union.get("geometry").unwrap_or(&Value::Null);
        ox -= number(geometry, "x").unwrap_or(0.0);
        oy -= number(geometry, "y").unwrap_or(0.0);
    }
    let parts: Vec<FlattenPart> = nodes
        .iter()
        .map(|node| {
            let id = id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default();
            let (x, y, width, height) = drawn_box(&boxes, id, node);
            let geometry = lh_core::Geometry {
                x: x - ox,
                y: y - oy,
                width,
                height,
                rotation: number(node.get("geometry").unwrap_or(&Value::Null), "rotation")
                    .unwrap_or(0.0),
            };
            FlattenPart {
                kind: match node.get("kind").and_then(Value::as_str) {
                    Some("frame") => lh_core::NodeKind::Frame,
                    Some("group") => lh_core::NodeKind::Group,
                    Some("ellipse") => lh_core::NodeKind::Ellipse,
                    Some("text") => lh_core::NodeKind::Text,
                    Some("image") => lh_core::NodeKind::Image,
                    Some("instance") => lh_core::NodeKind::Instance,
                    _ => lh_core::NodeKind::Rect,
                },
                shape: node.get("shape").cloned(),
                surface: Some(geometry_surface(node)),
                geometry,
            }
        })
        .collect();
    let result = flatten_parts(&parts).map_err(PlanError::Flatten)?;
    // The union itself keeps its place; its parts go. Otherwise the
    // bottommost layer keeps, which is the first after the sort.
    let plan_nodes = match union_keeper {
        Some(keeper) => std::iter::once(keeper).chain(nodes.into_iter()).collect(),
        None => nodes,
    };
    let owned_ids: Vec<String> = plan_nodes
        .iter()
        .map(|node| {
            id_of(node.get("id").unwrap_or(&Value::Null))
                .unwrap_or_default()
                .to_string()
        })
        .collect();
    let owned_refs: Vec<&str> = owned_ids.iter().map(String::as_str).collect();
    let _ = keeper_id;
    flatten_plan_from_geometry(doc, &owned_refs, &plan_nodes, result)
}

/// The flatten plan from a computed path, without touching the engine.
/// The TypeScript core builds the same plan from the engine's geometry.
pub fn flatten_plan_from_geometry(
    doc: &Value,
    layer_ids: &[&str],
    nodes: &[Value],
    result: lh_render::flatten::FlattenResult,
) -> Result<Plan, PlanError> {
    let keeper = &nodes[0];
    let mut patch_surface = keeper.get("surface").cloned().unwrap_or_else(|| json!({}));
    if !patch_surface.is_object() {
        patch_surface = json!({});
    }
    patch_surface["curves"] = serde_json::to_value(&result.curves).unwrap();
    patch_surface.as_object_mut().unwrap().remove("network");
    patch_surface.as_object_mut().unwrap().remove("boolean");
    match result.path_box {
        Some(box_value) => patch_surface["path_box"] = serde_json::to_value(box_value).unwrap(),
        None => {
            patch_surface.as_object_mut().unwrap().remove("path_box");
        }
    }
    if result.path_open {
        patch_surface["path_open"] = json!(true);
    } else {
        patch_surface.as_object_mut().unwrap().remove("path_open");
    }
    match &result.fill_rule {
        Some(rule) => patch_surface["fill_rule"] = rule.clone(),
        None => {
            patch_surface.as_object_mut().unwrap().remove("fill_rule");
        }
    }
    let mut losses: Vec<Value> = Vec::new();
    if nodes.len() > 1 {
        for stroke in patch_surface
            .get("strokes")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            losses.push(loss(
                "stroke",
                name_of(keeper),
                text(stroke, "id").as_deref().unwrap_or_default(),
            ));
        }
        patch_surface.as_object_mut().unwrap().remove("strokes");
    }
    let mut patch = serde_json::Map::new();
    patch.insert("surface".into(), patch_surface);
    // A union keeper often carries no paint of its own: its picture came
    // from its parts. When the keeper has no ink and every part paints
    // the same, the keeper takes that paint, or the result draws nothing.
    let keeper_has_ink = paint_solid_alpha(keeper.get("paint").unwrap_or(&Value::Null))
        .is_some_and(|a| a > 0.0)
        || keeper
            .get("paint")
            .and_then(|paint| paint.get("kind"))
            .and_then(Value::as_str)
            .is_some_and(|kind| kind != "none")
        || keeper
            .get("surface")
            .and_then(|s| s.get("fills"))
            .and_then(Value::as_array)
            .is_some_and(|fills| !fills.is_empty());
    if !keeper_has_ink && nodes.len() > 1 {
        let shared = nodes[1..]
            .iter()
            .find_map(|node| node.get("paint").cloned());
        if let Some(paint) = shared
            && paint.get("kind").and_then(Value::as_str) != Some("none")
            && nodes[1..]
                .iter()
                .all(|node| node.get("paint") == Some(&paint))
        {
            patch.insert("paint".into(), paint);
        }
    }
    let mut geometry = keeper.get("geometry").cloned().unwrap_or_else(|| json!({}));
    if geometry.is_object() {
        geometry["x"] = json!(result.geometry.x);
        geometry["y"] = json!(result.geometry.y);
        geometry["width"] = json!(result.geometry.width);
        geometry["height"] = json!(result.geometry.height);
        patch.insert("geometry".into(), geometry);
    }
    if keeper.get("shape").is_some_and(|shape| !shape.is_null()) {
        patch.insert("shape".into(), Value::Null);
    }
    if text(keeper, "style").is_some() {
        patch.insert("style".into(), Value::Null);
        list_style_losses(keeper, &mut losses);
    }
    let private = nodes.iter().find_map(private_role);
    if let Some(role) = private
        && private_role(keeper).is_none()
    {
        patch.insert("semantic_role".into(), Value::String(role.to_string()));
    }
    let mut operations = vec![
        json!({ "kind": "UpdateNode", "id": id_json(layer_ids[0]), "patch": Value::Object(patch) }),
    ];
    for node in &nodes[1..] {
        dropped_losses(doc, node, keeper, &mut losses);
        operations.push(json!({ "kind": "DeleteNode", "id": id_json(id_of(node.get("id").unwrap_or(&Value::Null)).unwrap_or_default()) }));
    }
    Ok(Plan { operations, losses })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn node(id: &str, overrides: Value) -> Value {
        let mut base = json!({
            "id": id, "kind": "rect", "name": format!("layer-{id}"), "parent_id": null,
            "children": [], "visible": true, "locked": false,
            "geometry": { "x": 0, "y": 0, "width": 100, "height": 100, "rotation": 0 },
            "layout": { "kind": "none" }, "size_mode": ["fixed", "fixed"],
            "min": [0, 0], "max": [1000, 1000], "paint": { "kind": "none" },
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
        });
        if let Some(map) = overrides.as_object() {
            for (key, value) in map {
                base[key] = value.clone();
            }
        }
        base
    }

    fn document(nodes: Value) -> Value {
        json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-1", "project_id": "proj-1",
                "title": "t", "created_at": "2026-01-01", "updated_at": "2026-01-01",
                "pages": [{ "id": "page-1", "name": "Page", "nodes": nodes, "ordered_root_ids": ["n1", "n2"] }],
                "revision": 1, "active_branch": null,
            },
            "tokens": [], "components": [],
        })
    }

    fn stroke(id: &str, thickness: f32) -> Value {
        json!({
            "id": id, "visible": true, "thickness": thickness, "align": "center",
            "cap": "butt", "join": "miter", "dash": [],
            "color": { "r": 10, "g": 20, "b": 30, "a": 255 },
        })
    }

    fn line_surface(stroke: Value) -> Value {
        json!({
            "curves": [{ "id": "c1", "p0": { "x": 10.0, "y": 50.0 }, "c1": { "x": 10.0, "y": 50.0 }, "c2": { "x": 90.0, "y": 50.0 }, "p1": { "x": 90.0, "y": 50.0 } }],
            "strokes": [stroke], "path_open": true,
        })
    }

    #[test]
    fn outlining_a_line_without_a_fill_replaces_it_in_place() {
        let doc = document(json!([node(
            "n1",
            json!({ "surface": line_surface(stroke("s1", 10.0)) })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        assert_eq!(plan.operations.len(), 1);
        let patch = &plan.operations[0]["patch"];
        assert_eq!(patch["surface"]["curves"].as_array().unwrap().len(), 4);
        assert_eq!(patch["surface"]["fills"][0]["paint"]["color"]["r"], 10);
        assert!(patch["surface"].get("strokes").is_none());
        assert_eq!(
            plan.losses,
            vec![json!({ "kind": "stroke", "name": "layer-n1", "what": "s1" })]
        );
    }

    #[test]
    fn outlining_a_filled_layer_puts_the_outline_above_it() {
        let doc = document(json!([node(
            "n1",
            json!({
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "surface": line_surface(stroke("s1", 10.0)),
            })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        assert_eq!(plan.operations.len(), 3);
        assert_eq!(plan.operations[0]["kind"], "CreateNode");
        let created = &plan.operations[0]["node"];
        assert_eq!(created["name"], "layer-n1 outline");
        assert_eq!(created["paint"], json!({ "kind": "none" }));
        assert_eq!(created["surface"]["curves"].as_array().unwrap().len(), 4);
        assert_eq!(plan.operations[1]["kind"], "MoveNode");
        assert_eq!(plan.operations[2]["kind"], "UpdateNode");
    }

    /// Time to outline 100 shapes (E22). Run with `-- --ignored --nocapture`.
    #[test]
    #[ignore = "timing only"]
    fn time_to_outline_hundred_shapes() {
        let mut layers = Vec::new();
        for i in 0..100 {
            let kind = match i % 3 {
                0 => "rect",
                1 => "ellipse",
                _ => "rect",
            };
            let mut surface = json!({ "strokes": [stroke("s1", 6.0)] });
            if kind == "rect" && i % 6 == 0 {
                surface["corners"] = json!({ "radii": [8.0, 8.0, 8.0, 8.0], "smooth": 0.0, "proportion_lock": false });
            }
            if i % 3 == 2 {
                surface = line_surface(stroke("s1", 6.0));
            }
            layers.push(node(
                &format!("n{i}"),
                json!({ "kind": kind, "geometry": { "x": i as f32, "y": i as f32, "width": 40.0, "height": 30.0, "rotation": 0.0 }, "surface": surface }),
            ));
        }
        let doc = document(json!(layers));
        let start = std::time::Instant::now();
        for i in 0..100 {
            outline_stroke_plan(&doc, &format!("n{i}")).unwrap();
        }
        eprintln!(
            "outline 100 shapes: {:?} ({:?} each)",
            start.elapsed(),
            start.elapsed() / 100
        );
    }

    #[test]
    fn outlining_a_text_layer_refuses_in_words() {
        // A text has no curves of its own to outline: the plan refuses with
        // the `no-geometry` code, which the interface turns into a sentence.
        let doc = document(json!([node(
            "n1",
            json!({ "kind": "text", "surface": { "strokes": [stroke("s1", 10.0)] } })
        )]));
        assert_eq!(
            outline_stroke_plan(&doc, "n1").unwrap_err().code(),
            "no-geometry"
        );
    }

    #[test]
    fn a_fill_layer_in_a_row_takes_the_drawn_width_from_tagged_layout() {
        // The document as the app stores it: layout and paint tagged, children
        // carried, the Fill layer stored at 10 px in a 560 px row.
        let board = node(
            "Board",
            json!({
                "kind": "frame",
                "geometry": { "x": 0, "y": 0, "width": 640, "height": 420, "rotation": 0 },
                "paint": { "solid": { "r": 255, "g": 255, "b": 255, "a": 255 } },
                "children": ["Row"],
            }),
        );
        let mut row = node(
            "Row",
            json!({
                "kind": "frame",
                "parent_id": "Board",
                "geometry": { "x": 40, "y": 40, "width": 560, "height": 120, "rotation": 0 },
                "layout": { "row": { "gap": 10, "padding": { "top": 10, "right": 10, "bottom": 10, "left": 10 }, "align": "start" } },
                "paint": "none",
                "children": ["Left", "Fill line", "Right"],
            }),
        );
        row["paint"] = json!("none");
        let left = node(
            "Left",
            json!({
                "parent_id": "Row",
                "geometry": { "x": 0, "y": 0, "width": 100, "height": 40, "rotation": 0 },
                "paint": { "solid": { "r": 40, "g": 90, "b": 200, "a": 255 } },
            }),
        );
        let fill = node(
            "Fill line",
            json!({
                "parent_id": "Row",
                "geometry": { "x": 0, "y": 0, "width": 10, "height": 40, "rotation": 0 },
                "size_mode": ["fill", "fixed"],
                "paint": "none",
                "surface": { "strokes": [stroke("s1", 8.0)] },
            }),
        );
        let right = node(
            "Right",
            json!({
                "parent_id": "Row",
                "geometry": { "x": 0, "y": 0, "width": 100, "height": 40, "rotation": 0 },
                "paint": { "solid": { "r": 40, "g": 90, "b": 200, "a": 255 } },
            }),
        );
        let mut doc = document(json!([board, row, left, fill, right]));
        doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["Board"]);
        let plan = outline_stroke_plan(&doc, "Fill line").unwrap();
        let patch = &plan.operations[0]["patch"];
        assert_eq!(patch["geometry"]["width"], json!(320.0));
        assert_eq!(patch["geometry"]["height"], json!(40.0));
    }

    #[test]
    fn a_locked_layer_refuses() {
        let doc = document(json!([node(
            "n1",
            json!({ "locked": true, "surface": line_surface(stroke("s1", 10.0)) })
        )]));
        assert_eq!(
            outline_stroke_plan(&doc, "n1").unwrap_err().code(),
            "locked"
        );
    }

    fn gradient_fill_surface(stroke: Value) -> Value {
        json!({
            "curves": [{ "id": "c1", "p0": { "x": 10.0, "y": 50.0 }, "c1": { "x": 10.0, "y": 50.0 }, "c2": { "x": 90.0, "y": 50.0 }, "p1": { "x": 90.0, "y": 50.0 } }],
            "strokes": [stroke],
            "path_open": true,
            "fills": [{
                "id": "f1", "visible": true, "opacity": 1.0, "blend": "normal",
                "paint": { "kind": "gradient", "gradient": { "kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [{ "id": "a", "offset": 0.0, "color": { "r": 1, "g": 2, "b": 3, "a": 255 } }] } }
            }],
        })
    }

    #[test]
    fn a_gradient_fill_counts_as_a_fill() {
        let doc = document(json!([node(
            "n1",
            json!({ "surface": gradient_fill_surface(stroke("s1", 10.0)) })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        // A gradient fill keeps its layer: the outline is a new layer above.
        assert_eq!(plan.operations[0]["kind"], "CreateNode");
    }

    #[test]
    fn a_second_visible_stroke_goes_above_even_without_a_fill() {
        let mut surface = line_surface(stroke("s1", 10.0));
        surface["strokes"] = json!([stroke("s1", 10.0), stroke("s2", 4.0)]);
        let doc = document(json!([node("n1", json!({ "surface": surface }))]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        assert_eq!(plan.operations[0]["kind"], "CreateNode");
        // The original keeps its second stroke, untouched.
        let patch = &plan.operations[2]["patch"]["surface"];
        assert_eq!(patch["strokes"].as_array().unwrap().len(), 1);
        assert_eq!(patch["strokes"][0]["id"], "s2");
    }

    #[test]
    fn a_stroke_paint_moves_to_the_fill() {
        let mut s = stroke("s1", 10.0);
        s["paint"] = json!({
            "kind": "gradient",
            "gradient": { "kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [{ "id": "a", "offset": 0.0, "color": { "r": 9, "g": 8, "b": 7, "a": 255 } }] }
        });
        let doc = document(json!([node("n1", json!({ "surface": line_surface(s) }))]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let gradient = &plan.operations[0]["patch"]["surface"]["fills"][0]["paint"]["gradient"];
        assert_eq!(gradient["kind"], "linear");
        // The stroke paint was spread over the box grown by half the thickness
        // (5 of 100), so the gradient is re-aimed onto the drawn box.
        assert!((gradient["x0"].as_f64().unwrap() - -0.05).abs() < 1e-6);
        assert!((gradient["x1"].as_f64().unwrap() - 1.05).abs() < 1e-6);
    }

    #[test]
    fn a_stroke_colour_token_and_its_opacity_stay_on_the_new_fill() {
        let mut s = stroke("s1", 10.0);
        s["color_token"] = json!("tok-ink");
        s["color_opacity"] = json!(0.4);
        let doc = document(json!([node("n1", json!({ "surface": line_surface(s) }))]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let paint = &plan.operations[0]["patch"]["surface"]["fills"][0]["paint"];
        assert_eq!(paint["color_token"], json!("tok-ink"), "{paint}");
        assert_eq!(paint["color_opacity"], json!(0.4), "{paint}");
    }

    #[test]
    fn a_filled_layer_keeps_the_stroke_colour_token_on_the_outline_above() {
        let mut s = stroke("s1", 6.0);
        s["color_token"] = json!("tok-ink");
        s["color_opacity"] = json!(0.5);
        let doc = document(json!([node(
            "n1",
            json!({
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "surface": { "strokes": [s] },
            })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let paint = &plan.operations[0]["node"]["surface"]["fills"][0]["paint"];
        assert_eq!(paint["color_token"], json!("tok-ink"), "{paint}");
        assert_eq!(paint["color_opacity"], json!(0.5), "{paint}");
    }

    #[test]
    fn a_gradient_stop_colour_token_and_opacity_stay_on_the_new_fill() {
        let mut s = stroke("s1", 10.0);
        s["paint"] = json!({
            "kind": "gradient",
            "gradient": { "kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [
                { "id": "a", "offset": 0.0, "color": { "r": 9, "g": 8, "b": 7, "a": 255 }, "color_token": "tok-a", "color_opacity": 0.3 },
                { "id": "b", "offset": 1.0, "color": { "r": 1, "g": 2, "b": 3, "a": 255 }, "color_token": "tok-b" }
            ] }
        });
        let doc = document(json!([node("n1", json!({ "surface": line_surface(s) }))]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let stops =
            &plan.operations[0]["patch"]["surface"]["fills"][0]["paint"]["gradient"]["stops"];
        assert_eq!(stops[0]["color_token"], json!("tok-a"), "{stops}");
        assert_eq!(stops[0]["color_opacity"], json!(0.3), "{stops}");
        assert_eq!(stops[1]["color_token"], json!("tok-b"), "{stops}");
    }

    #[test]
    fn a_width_token_goes_and_stands_in_the_list() {
        let mut s = stroke("s1", 10.0);
        s["width_token"] = json!("tok-w");
        let doc = document(json!([node("n1", json!({ "surface": line_surface(s) }))]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let paint = &plan.operations[0]["patch"]["surface"]["fills"][0]["paint"];
        assert!(paint.get("width_token").is_none(), "{paint}");
        assert!(
            plan.losses.iter().any(|loss| loss
                == &json!({ "kind": "token", "name": "layer-n1", "what": "width_token" })),
            "{plan:?}"
        );
    }

    fn appearance(id: &str, stroke: Value) -> Value {
        json!({
            "id": id, "name": id, "kind": "appearance",
            "strokes": [stroke],
        })
    }

    #[test]
    fn outlining_a_styled_stroke_detaches_the_style_and_lists_it() {
        let mut doc = document(json!([node(
            "n1",
            json!({
                "style": "ink",
                "surface": {
                    "curves": [{ "id": "c1", "p0": { "x": 10.0, "y": 50.0 }, "c1": { "x": 10.0, "y": 50.0 }, "c2": { "x": 90.0, "y": 50.0 }, "p1": { "x": 90.0, "y": 50.0 } }],
                    "path_open": true,
                },
            })
        )]));
        doc["styles"] = json!([appearance("ink", stroke("s1", 10.0))]);
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let patch = &plan.operations[0]["patch"];
        assert_eq!(patch["style"], Value::Null, "{patch}");
        assert!(
            plan.losses
                .iter()
                .any(|loss| loss == &json!({ "kind": "style", "name": "layer-n1", "what": "ink" })),
            "{plan:?}"
        );
        assert_eq!(patch["surface"]["fills"][0]["id"], json!("fill-outline"));
    }

    #[test]
    fn outlining_above_a_filled_layer_copies_its_modes_onto_the_outline() {
        let doc = document(json!([node(
            "n1",
            json!({
                "modes": { "brand": "night" },
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "surface": { "strokes": [stroke("s1", 6.0)] },
            })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        assert_eq!(
            plan.operations[0]["node"]["modes"],
            json!({ "brand": "night" })
        );
    }

    #[test]
    fn flattening_a_styled_layer_detaches_the_style_and_lists_it() {
        let mut a = node(
            "n1",
            json!({ "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 } }),
        );
        let b = node(
            "n2",
            json!({ "style": "ink", "geometry": { "x": 20, "y": 0, "width": 40, "height": 40, "rotation": 0 } }),
        );
        a["geometry"] = json!({ "x": 0, "y": 0, "width": 40, "height": 40, "rotation": 0 });
        let mut doc = document(json!([a, b]));
        doc["styles"] = json!([{
            "id": "ink", "name": "ink", "kind": "appearance",
            "fills": [{ "id": "f", "visible": true, "opacity": 1.0, "blend": "normal",
                "paint": { "kind": "solid", "color": { "r": 0, "g": 0, "b": 200, "a": 255 } } }]
        }]);
        let plan = flatten_plan(&doc, &["n1", "n2"]).unwrap();
        assert!(
            plan.losses
                .iter()
                .any(|loss| loss == &json!({ "kind": "style", "name": "layer-n2", "what": "ink" })),
            "{plan:?}"
        );
    }

    #[test]
    #[test]
    fn flattening_a_union_with_a_private_part_makes_the_result_private() {
        let mut union = node(
            "u",
            json!({
                "kind": "rect",
                "surface": { "boolean": { "op": "union", "argument_ids": ["a", "b"] } },
            }),
        );
        union["children"] = json!(["a", "b"]);
        let mut a = node(
            "a",
            json!({
                "parent_id": "u",
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "geometry": { "x": 0, "y": 0, "width": 20, "height": 20, "rotation": 0 },
            }),
        );
        let mut b = node(
            "b",
            json!({
                "parent_id": "u",
                "semantic_role": "private",
                "name": "Secret bit",
                "paint": { "kind": "solid", "r": 0, "g": 0, "b": 200, "a": 255 },
                "geometry": { "x": 10, "y": 0, "width": 20, "height": 20, "rotation": 0 },
            }),
        );
        let _ = (&mut a, &mut b);
        let mut doc = document(json!([union, a, b]));
        doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["u"]);
        let plan = flatten_plan(&doc, &["u"]).unwrap();
        assert_eq!(
            plan.operations[0]["patch"]["semantic_role"],
            json!("private"),
            "{plan:?}"
        );
    }

    #[test]
    fn a_stroke_colour_link_moves_to_the_fill_and_the_width_link_goes() {
        let doc = document(json!([node(
            "n1",
            json!({
                "token_bindings": { "stroke": { "value": "tok-col" }, "stroke_width": { "value": "tok-w" }, "fill": { "value": "tok-fill" } },
                "surface": line_surface(stroke("s1", 10.0)),
            })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let bindings = &plan.operations[0]["patch"]["token_bindings"];
        assert_eq!(bindings["fill"], json!({ "value": "tok-col" }));
        assert!(bindings.get("stroke").is_none());
        assert!(bindings.get("stroke_width").is_none());
        assert!(
            plan.losses.iter().any(|loss| loss
                == &json!({ "kind": "token", "name": "layer-n1", "what": "stroke_width" })),
            "{plan:?}"
        );
    }

    #[test]
    fn the_new_layer_is_built_from_nothing_for_a_star() {
        let doc = document(json!([node(
            "n1",
            json!({
                "kind": "rect",
                "shape": { "kind": "star", "points": 5, "ratio": 0.5 },
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "surface": { "strokes": [stroke("s1", 6.0)] },
                "opacity": 0.7,
                "token_bindings": { "fill": { "value": "tok-fill" } },
            })
        )]));
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let created = &plan.operations[0]["node"];
        assert_eq!(created["kind"], "rect");
        assert!(created.get("shape").is_none());
        assert_eq!(created["opacity"], 0.7);
        // The fill link belongs to the original fill, not to the outline.
        assert!(created.get("token_bindings").is_none());
        assert!(created["surface"]["curves"].as_array().unwrap().len() > 0);
    }

    #[test]
    fn shapes_with_a_fill_get_a_fresh_layer_without_a_shape() {
        let filled = json!({ "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 } });
        let cases = vec![
            (
                "ellipse",
                json!({ "kind": "ellipse", "surface": { "strokes": [stroke("s1", 6.0)] } }),
            ),
            (
                "arc",
                json!({ "kind": "ellipse", "shape": { "kind": "arc", "start": 0.0, "sweep": 180.0, "inner": 0.0 }, "surface": { "strokes": [stroke("s1", 6.0)] } }),
            ),
            (
                "rounded",
                json!({ "kind": "rect", "surface": { "corners": [{ "radius": 8.0 }], "strokes": [stroke("s1", 6.0)] } }),
            ),
        ];
        for (name, over) in cases {
            let mut merged = filled.clone();
            for (k, v) in over.as_object().unwrap() {
                merged[k] = v.clone();
            }
            let doc = document(json!([node("n1", merged)]));
            let plan = outline_stroke_plan(&doc, "n1").unwrap_or_else(|e| panic!("{name}: {e}"));
            let created = &plan.operations[0]["node"];
            assert_eq!(created["kind"], "rect", "{name}");
            assert!(created.get("shape").is_none(), "{name}");
            assert!(
                created["surface"]["curves"].as_array().unwrap().len() > 0,
                "{name}"
            );
            // The original keeps its shape, loses only the stroke.
            assert!(
                plan.operations[2]["patch"]["surface"]
                    .get("strokes")
                    .is_none(),
                "{name}"
            );
        }
    }

    #[test]
    fn flatten_lists_effects_that_differ_from_the_keeper() {
        let doc = document(json!([
            node(
                "n1",
                json!({ "geometry": { "x": 10, "y": 10, "width": 20, "height": 20, "rotation": 0 } })
            ),
            node(
                "n2",
                json!({ "geometry": { "x": 40, "y": 10, "width": 20, "height": 20, "rotation": 0 }, "surface": { "shadows": [{ "id": "sh1" }] } })
            ),
        ]));
        let plan = flatten_plan(&doc, &["n1", "n2"]).unwrap();
        assert!(
            plan.losses
                .iter()
                .any(|l| l == &json!({ "kind": "effects", "name": "layer-n2", "what": "shadows" })),
            "{:?}",
            plan.losses
        );
    }

    #[test]
    fn a_middle_layer_in_a_row_is_placed_freely_at_its_drawn_place() {
        let frame = node(
            "frame",
            json!({
                "kind": "frame",
                "geometry": { "x": 0, "y": 0, "width": 300, "height": 100, "rotation": 0 },
                "layout": { "kind": "row", "gap": 10, "padding": { "top": 10, "right": 10, "bottom": 10, "left": 10 }, "align": "start" },
                "children": ["a", "n1", "b"],
            }),
        );
        let a = node(
            "a",
            json!({ "parent_id": "frame", "geometry": { "x": 0, "y": 0, "width": 50, "height": 50, "rotation": 0 } }),
        );
        let middle = node(
            "n1",
            json!({
                "parent_id": "frame",
                "geometry": { "x": 0, "y": 0, "width": 50, "height": 50, "rotation": 0 },
                "paint": { "kind": "solid", "r": 200, "g": 0, "b": 0, "a": 255 },
                "surface": line_surface(stroke("s1", 10.0)),
            }),
        );
        let b = node(
            "b",
            json!({ "parent_id": "frame", "geometry": { "x": 0, "y": 0, "width": 50, "height": 50, "rotation": 0 } }),
        );
        let mut doc = document(json!([frame, a, middle, b]));
        // The frame is the root of this document; the engine lays it out.
        doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["frame"]);
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        let created = &plan.operations[0]["node"];
        // Drawn at x = padding 10 + first child 50 + gap 10 = 70, y = 10.
        assert_eq!(
            created["placement"]["x"],
            json!({ "kind": "start", "offset": 70.0 })
        );
        assert_eq!(
            created["placement"]["y"],
            json!({ "kind": "start", "offset": 10.0 })
        );
        assert_eq!(created["size_mode"], json!(["fixed", "fixed"]));
    }

    #[test]
    fn a_component_root_gets_its_place_in_the_component() {
        let mut doc = document(json!([node(
            "n1",
            json!({ "surface": line_surface(stroke("s1", 10.0)) })
        ),]));
        doc["components"] = json!([{
            "id": "comp-1", "name": "C", "root_node_id": "n1",
            "nodes": [
                node("other", json!({})),
                node("n1", json!({ "surface": line_surface(stroke("s1", 10.0)), "paint": { "kind": "solid", "r": 1, "g": 2, "b": 3, "a": 255 } })),
            ],
            "overrides_whitelist": [],
        }]);
        doc["manifest"]["pages"][0]["nodes"] = json!([]);
        let plan = outline_stroke_plan(&doc, "n1").unwrap();
        // Second node of the component: index 1, so the outline goes to 2.
        assert_eq!(plan.operations[1]["index"], 2);
    }

    #[test]
    fn flatten_a_union_from_its_parts() {
        let union = node(
            "u",
            json!({
                "geometry": { "x": 10, "y": 10, "width": 60, "height": 20, "rotation": 0 },
                "surface": { "boolean": { "op": "union", "argument_ids": ["a", "b"] } },
            }),
        );
        let a = node(
            "a",
            json!({ "geometry": { "x": 10, "y": 10, "width": 20, "height": 20, "rotation": 0 } }),
        );
        let b = node(
            "b",
            json!({ "geometry": { "x": 40, "y": 10, "width": 20, "height": 20, "rotation": 0 } }),
        );
        let doc = document(json!([union, a, b]));
        let plan = flatten_plan(&doc, &["u"]).unwrap();
        assert_eq!(plan.operations[0]["id"], json!({ "value": "u" }));
        assert_eq!(
            plan.operations[1..],
            [
                json!({ "kind": "DeleteNode", "id": { "value": "a" } }),
                json!({ "kind": "DeleteNode", "id": { "value": "b" } }),
            ]
        );
        assert!(
            plan.losses
                .iter()
                .any(|loss| loss == &json!({ "kind": "layer", "name": "layer-a", "what": "a" })),
            "{plan:?}"
        );
    }

    #[test]
    fn flatten_a_union_with_a_subtract_argument_refuses() {
        let union = node(
            "u",
            json!({
                "surface": { "boolean": { "op": "union", "argument_ids": ["a"] } },
            }),
        );
        let a = node(
            "a",
            json!({ "surface": { "boolean": { "op": "subtract", "argument_ids": [] } } }),
        );
        let doc = document(json!([union, a]));
        assert_eq!(
            flatten_plan(&doc, &["u"]).unwrap_err().code(),
            "boolean-operation"
        );
    }

    #[test]
    fn flatten_refuses_a_hidden_layer() {
        let doc = document(json!([
            node("n1", json!({})),
            node("n2", json!({ "visible": false })),
        ]));
        assert_eq!(
            flatten_plan(&doc, &["n1", "n2"]).unwrap_err().code(),
            "hidden-layer"
        );
    }

    #[test]
    fn flatten_keeps_the_bottommost_and_lists_what_differs() {
        let doc = document(json!([
            node(
                "n2",
                json!({ "geometry": { "x": 40, "y": 10, "width": 20, "height": 20, "rotation": 0 }, "paint": { "kind": "solid", "r": 1, "g": 2, "b": 3, "a": 255 }, "opacity": 0.5 })
            ),
            node(
                "n1",
                json!({ "geometry": { "x": 10, "y": 10, "width": 20, "height": 20, "rotation": 0 } })
            ),
        ]));
        // Input order is topmost first; the result keeps the bottommost (n1).
        let plan = flatten_plan(&doc, &["n2", "n1"]).unwrap();
        assert_eq!(plan.operations[0]["id"], json!({ "value": "n1" }));
        assert_eq!(
            plan.operations[1],
            json!({ "kind": "DeleteNode", "id": { "value": "n2" } })
        );
        // n2's fill and opacity differ from n1's, so both stand in the list.
        assert!(
            plan.losses
                .iter()
                .any(|l| l["kind"] == "fill" && l["name"] == "layer-n2")
        );
        assert!(
            plan.losses
                .iter()
                .any(|l| l["kind"] == "opacity" && l["name"] == "layer-n2")
        );
    }

    #[test]
    fn flatten_keeps_the_first_id_and_drops_the_rest() {
        let doc = document(json!([
            node(
                "n1",
                json!({ "geometry": { "x": 10, "y": 10, "width": 20, "height": 20, "rotation": 0 } })
            ),
            node(
                "n2",
                json!({ "geometry": { "x": 40, "y": 10, "width": 20, "height": 20, "rotation": 0 }, "paint": { "kind": "solid", "r": 1, "g": 2, "b": 3, "a": 255 } })
            ),
        ]));
        let plan = flatten_plan(&doc, &["n1", "n2"]).unwrap();
        assert_eq!(plan.operations[0]["id"], json!({ "value": "n1" }));
        assert_eq!(
            plan.operations[0]["patch"]["surface"]["curves"]
                .as_array()
                .unwrap()
                .len(),
            8
        );
        assert_eq!(
            plan.operations[1],
            json!({ "kind": "DeleteNode", "id": {"value": "n2"} })
        );
        assert!(
            plan.losses
                .iter()
                .any(|loss| loss == &json!({ "kind": "layer", "name": "layer-n2", "what": "n2" }))
        );
        assert!(
            plan.losses
                .iter()
                .any(|loss| loss["kind"] == "fill" && loss["name"] == "layer-n2")
        );
    }
}

#[cfg(test)]
fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/outline-cases.json"
    ))
    .unwrap()
}

#[cfg(test)]
fn row_curve(row: &[Value], prefix: &str, index: usize) -> CubicCurve {
    let f = |i: usize| row[i].as_f64().unwrap() as f32;
    CubicCurve {
        id: format!("{prefix}-{index}"),
        p0: Vec2 { x: f(0), y: f(1) },
        c1: Vec2 { x: f(2), y: f(3) },
        c2: Vec2 { x: f(4), y: f(5) },
        p1: Vec2 { x: f(6), y: f(7) },
    }
}

#[cfg(test)]
fn rows(rows: &Value, prefix: &str) -> Vec<CubicCurve> {
    rows.as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(i, row)| row_curve(row.as_array().unwrap(), prefix, i))
        .collect()
}

#[test]
fn shared_outline_cases_match_the_stroke_engine() {
    let fixture = fixture();
    for case in fixture["outline"]["cases"].as_array().unwrap() {
        let surface = NodeSurface {
            curves: Some(rows(&case["curves"], "c")),
            path_open: Some(case["path_open"].as_bool().unwrap()),
            ..Default::default()
        };
        let stroke = lh_core::surface::StrokeLayer {
            id: "s1".into(),
            visible: true,
            thickness: case["stroke"]["thickness"].as_f64().unwrap() as f32,
            align: lh_core::surface::StrokeAlign::Center,
            cap: case["stroke"]["cap"].as_str().unwrap().to_string(),
            join: case["stroke"]["join"].as_str().unwrap().to_string(),
            dash: case["stroke"]["dash"]
                .as_array()
                .unwrap()
                .iter()
                .map(|d| d.as_f64().unwrap() as f32)
                .collect(),
            color: lh_core::surface::Rgba {
                r: 10,
                g: 20,
                b: 30,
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
        };
        let result =
            lh_render::surface_outline::outline_stroke_with(&surface, &stroke, 4.0, 0.05, true)
                .unwrap();
        let want = rows(&case["want"], "want");
        assert_eq!(result.curves.len(), want.len(), "{}", case["name"]);
        for (got, expected) in result.curves.iter().zip(&want) {
            for (g, e) in [
                (got.p0.x, expected.p0.x),
                (got.p0.y, expected.p0.y),
                (got.c1.x, expected.c1.x),
                (got.c1.y, expected.c1.y),
                (got.c2.x, expected.c2.x),
                (got.c2.y, expected.c2.y),
                (got.p1.x, expected.p1.x),
                (got.p1.y, expected.p1.y),
            ] {
                assert!((g - e).abs() < 0.01, "{}: {g} vs {e}", case["name"]);
            }
        }
    }
}

/// Numbers compare by value, not by how they were written (`40` vs `40.0`).
#[cfg(test)]
fn normalize_numbers(value: &mut Value) {
    match value {
        Value::Number(number) => {
            if let Some(f) = number.as_f64() {
                *value = json!((f * 1000.0).round() / 1000.0);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(normalize_numbers),
        Value::Object(map) => map.values_mut().for_each(normalize_numbers),
        _ => {}
    }
}

#[cfg(test)]
fn assert_json_eq(got: &Value, want: &Value, name: &str) {
    let mut got = got.clone();
    let mut want = want.clone();
    normalize_numbers(&mut got);
    normalize_numbers(&mut want);
    assert_eq!(got, want, "{name}");
}

#[test]
fn shared_plan_cases_match_the_builder() {
    let fixture = fixture();
    for case in fixture["plans"]["outline"].as_array().unwrap() {
        let doc = &case["document"];
        let stroke: StrokeLayer =
            serde_json::from_value(case["geometry"]["stroke"].clone()).unwrap();
        let result = lh_render::surface_outline::OutlineResult {
            curves: rows(&case["geometry"]["curves"], "outline"),
            stroke_id: case["geometry"]["stroke_id"].as_str().unwrap().to_string(),
            stroke,
            paint: None,
        };
        let mut plan =
            outline_plan_from_geometry(doc, case["node_id"].as_str().unwrap(), result).unwrap();
        // The new layer gets a fresh id; the case writes it as "new-id".
        if plan.operations[0]["kind"] == "CreateNode" {
            let fresh = plan.operations[0]["node"]["id"]["value"]
                .as_str()
                .unwrap()
                .to_string();
            for operation in &mut plan.operations {
                if operation["kind"] == "CreateNode" {
                    operation["node"]["id"]["value"] = json!("new-id");
                } else if operation["kind"] == "MoveNode" && operation["id"]["value"] == fresh {
                    operation["id"]["value"] = json!("new-id");
                }
            }
        }
        let plan_json = plan.to_json();
        assert_json_eq(
            &plan_json["operations"],
            &case["want"]["operations"],
            case["name"].as_str().unwrap(),
        );
        assert_json_eq(
            &plan_json["losses"],
            &case["want"]["losses"],
            case["name"].as_str().unwrap(),
        );
    }
    for case in fixture["plans"]["flatten"].as_array().unwrap() {
        let doc = &case["document"];
        let layer_ids: Vec<&str> = case["layer_ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_str().unwrap())
            .collect();
        let nodes: Vec<Value> = layer_ids
            .iter()
            .map(|id| find(doc, id).map(|located| node_at(doc, &located)).unwrap())
            .collect();
        let result = lh_render::flatten::FlattenResult {
            curves: rows(&case["geometry"]["curves"], "flat"),
            path_open: case["geometry"]["path_open"].as_bool().unwrap(),
            fill_rule: None,
            geometry: lh_core::Geometry {
                x: 10.0,
                y: 10.0,
                width: 50.0,
                height: 20.0,
                rotation: 0.0,
            },
            path_box: Some(json!({ "width": 50.0, "height": 20.0 })),
        };
        let plan = flatten_plan_from_geometry(doc, &layer_ids, &nodes, result).unwrap();
        let plan_json = plan.to_json();
        assert_json_eq(
            &plan_json["operations"],
            &case["want"]["operations"],
            case["name"].as_str().unwrap(),
        );
        assert_json_eq(
            &plan_json["losses"],
            &case["want"]["losses"],
            case["name"].as_str().unwrap(),
        );
    }
}
