//! Icons (`icons.1`). An icon is one layer that carries its drawing and a record of where it is from.
//!
//! The curves are written on a grid (`surface.drawing_box`) and drawn to fit the layer's box. A
//! line drawing states how wide its line is; a filled one says `fill_rule: "nonzero"`, so an inner
//! outline cuts a hole. All fields are optional, so other documents keep their bytes. A value that
//! is not one of them is kept as written and has no effect. Mirrors `icons.ts`.

use std::collections::BTreeMap;

use serde_json::{Map, Value};

use crate::surface::{CubicCurve, NodeSurface, Rgba, StrokeAlign, StrokeLayer, Vec2};
use crate::{Component, MAX_COORDINATE, Node, NodeKind, Paint};

pub const ICONS_FEATURE: &str = "icons.1";

pub const MAX_ICON_CURVES: usize = 2_000;
pub const MAX_LINE_WIDTH: f64 = 1_000.0;
pub const MAX_ICON_LABEL: usize = 200;

const RECORD_LIMITS: [(&str, usize); 6] = [
    ("set", 40),
    ("name", 80),
    ("version", 40),
    ("license", 80),
    ("weight", 16),
    ("label", MAX_ICON_LABEL),
];
const REQUIRED: [&str; 4] = ["set", "name", "version", "license"];

/// The grid of a drawing that draws.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DrawingBox {
    pub width: f64,
    pub height: f64,
    /// A line drawing: the curves are stroked this wide, in grid units.
    pub line_width: Option<f64>,
    /// `line_width` is in px and stays when the layer is resized.
    pub line_fixed: bool,
}

/// A record is an object with a text set and name. No other value has an effect.
fn record(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value
        .and_then(Value::as_object)
        .filter(|map| map.get("set").is_some_and(Value::is_string))
        .filter(|map| map.get("name").is_some_and(Value::is_string))
}

fn grid(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value
        .and_then(Value::as_object)
        .filter(|map| map.get("width").is_some_and(Value::is_number))
        .filter(|map| map.get("height").is_some_and(Value::is_number))
}

/// A text length as the web editor counts it.
fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

/// What is wrong with a record; `None` for a whole one and for a value that is no record.
#[must_use]
pub fn icon_record_error(value: Option<&Value>) -> Option<String> {
    let map = record(value)?;
    for (key, entry) in map {
        if key == "detached" {
            if *entry != Value::Bool(true) {
                return Some("icon.detached must be true or left out".to_string());
            }
            continue;
        }
        let Some((_, limit)) = RECORD_LIMITS.iter().find(|(name, _)| name == key) else {
            return Some(format!("icon has an unknown field \"{key}\""));
        };
        if !entry
            .as_str()
            .is_some_and(|text| !text.is_empty() && length(text) <= *limit)
        {
            return Some(format!(
                "icon.{key} must be a text of 1 to {limit} characters"
            ));
        }
    }
    REQUIRED
        .iter()
        .find(|key| !map.contains_key(**key))
        .map(|key| format!("icon.{key} is missing"))
}

/// What is wrong with a grid; `None` for a whole one and for a value that is no grid.
#[must_use]
pub fn drawing_box_error(value: Option<&Value>) -> Option<String> {
    let map = grid(value)?;
    let in_range = |entry: &Value, most: f64| entry.as_f64().is_some_and(|n| n > 0.0 && n <= most);
    for (key, entry) in map {
        match key.as_str() {
            "width" | "height" => {
                if !in_range(entry, f64::from(MAX_COORDINATE)) {
                    return Some(format!("drawing_box.{key} must be above 0"));
                }
            }
            "line_width" => {
                if !in_range(entry, MAX_LINE_WIDTH) {
                    return Some(format!(
                        "drawing_box.line_width must be above 0 and at most {MAX_LINE_WIDTH}"
                    ));
                }
            }
            "line_fixed" => {
                if *entry != Value::Bool(true) {
                    return Some("drawing_box.line_fixed must be true or left out".to_string());
                }
            }
            _ => return Some(format!("drawing_box has an unknown field \"{key}\"")),
        }
    }
    (map.contains_key("line_fixed") && !map.contains_key("line_width"))
        .then(|| "drawing_box.line_fixed needs line_width".to_string())
}

fn parse_box(value: Option<&Value>) -> Option<DrawingBox> {
    let map = grid(value)?;
    if drawing_box_error(value).is_some() {
        return None;
    }
    Some(DrawingBox {
        width: map.get("width")?.as_f64()?,
        height: map.get("height")?.as_f64()?,
        line_width: map.get("line_width").and_then(Value::as_f64),
        line_fixed: map.contains_key("line_fixed"),
    })
}

/// The grid of a surface, when it has one that draws.
#[must_use]
pub fn drawing_box_of(surface: &NodeSurface) -> Option<DrawingBox> {
    parse_box(surface.drawing_box.as_ref())
}

/// A zoomed copy of a layer: the grid follows its box, so only a line width in px grows with it.
pub fn scale_line_width(surface: &mut NodeSurface, scale: f32) {
    let Some(grid) = drawing_box_of(surface) else {
        return;
    };
    if let (true, Some(width)) = (grid.line_fixed, grid.line_width) {
        surface.drawing_box = Some(drawing_box_value(&DrawingBox {
            line_width: Some(width * f64::from(scale)),
            ..grid
        }));
    }
}

/// Whether the outlines of a surface are filled together, so an inner one can cut a hole.
#[must_use]
pub fn fills_nonzero(surface: &NodeSurface) -> bool {
    surface.fill_rule.as_ref().and_then(Value::as_str) == Some("nonzero")
}

/// The record of a layer, when it is whole.
#[must_use]
pub fn icon_of(node: &Node) -> Option<&Map<String, Value>> {
    record(node.icon.as_ref()).filter(|_| icon_record_error(node.icon.as_ref()).is_none())
}

/// Why a layer cannot be swapped or restyled as an icon.
#[must_use]
pub fn icon_refusal(node: &Node) -> Option<String> {
    let Some(map) = icon_of(node) else {
        return Some("the layer is not an icon".to_string());
    };
    if map.contains_key("detached") {
        return Some("the icon was turned into paths".to_string());
    }
    let has_grid = node.surface.as_ref().and_then(drawing_box_of).is_some();
    (node.kind != NodeKind::Rect || !has_grid).then(|| "the layer is not an icon".to_string())
}

/// How many px one grid unit is in a box of this size: the drawing keeps its proportions.
#[must_use]
pub fn drawing_scale(grid: &DrawingBox, width: f64, height: f64) -> f64 {
    (width / grid.width).min(height / grid.height).max(0.0)
}

/// A surface with a grid as the plain path it draws in a box of `width` by `height`, with the paint
/// of the layer. `None` for a surface without a grid. Mirrors `fitDrawing`.
#[must_use]
#[allow(clippy::cast_possible_truncation)]
pub fn fit_drawing(
    surface: &NodeSurface,
    paint: &Paint,
    width: f32,
    height: f32,
) -> Option<(NodeSurface, Paint)> {
    let grid = drawing_box_of(surface)?;
    let scale = drawing_scale(&grid, f64::from(width), f64::from(height));
    let left = (f64::from(width) - grid.width * scale) / 2.0;
    let top = (f64::from(height) - grid.height * scale) / 2.0;
    let place = |point: &Vec2| Vec2 {
        x: (left + f64::from(point.x) * scale) as f32,
        y: (top + f64::from(point.y) * scale) as f32,
    };
    let mut fitted = surface.clone();
    fitted.drawing_box = None;
    fitted.curves = Some(
        surface
            .curves
            .iter()
            .flatten()
            .map(|curve| CubicCurve {
                id: curve.id.clone(),
                p0: place(&curve.p0),
                c1: place(&curve.c1),
                c2: place(&curve.c2),
                p1: place(&curve.p1),
            })
            .collect(),
    );
    let Some(line_width) = grid.line_width else {
        return Some((fitted, paint.clone()));
    };
    if let Paint::Solid { r, g, b, a } = *paint {
        let thickness = if grid.line_fixed {
            line_width
        } else {
            line_width * scale
        };
        let line = StrokeLayer {
            id: "icon-line".to_string(),
            visible: true,
            thickness: thickness as f32,
            align: StrokeAlign::Center,
            cap: "round".to_string(),
            join: "round".to_string(),
            dash: Vec::new(),
            color: Rgba { r, g, b, a },
            sides: None,
            dash_fit: None,
            start_head: None,
            end_head: None,
            paint: None,
            color_token: None,
            color_opacity: None,
            width_token: None,
        };
        let mut strokes = vec![line];
        strokes.extend(surface.strokes.iter().flatten().cloned());
        fitted.strokes = Some(strokes);
    }
    // The paint colors the line, so it does not also fill what the line surrounds.
    Some((fitted, Paint::None))
}

/// What a swap or an override gives a layer.
#[derive(Debug, Clone)]
pub struct IconDrawing {
    record: Map<String, Value>,
    drawing_box: Map<String, Value>,
    fill_rule: bool,
    curves: Vec<CubicCurve>,
}

/// Read a drawing as `iconDrawingError` checks it.
///
/// # Errors
/// Returns what is wrong with it.
pub fn parse_icon_drawing(value: &Value) -> Result<IconDrawing, String> {
    let map = value
        .as_object()
        .ok_or_else(|| "an icon drawing must be an object".to_string())?;
    if let Some(extra) = map
        .keys()
        .find(|key| !["icon", "drawing_box", "fill_rule", "curves"].contains(&key.as_str()))
    {
        return Err(format!("an icon drawing has an unknown field \"{extra}\""));
    }
    let icon = record(map.get("icon"))
        .ok_or_else(|| "an icon drawing needs a record with a set and a name".to_string())?;
    let drawing_box = grid(map.get("drawing_box"))
        .ok_or_else(|| "an icon drawing needs a drawing_box".to_string())?;
    if let Some(msg) =
        icon_record_error(map.get("icon")).or_else(|| drawing_box_error(map.get("drawing_box")))
    {
        return Err(msg);
    }
    let fill_rule = match map.get("fill_rule") {
        None => false,
        Some(Value::String(rule)) if rule == "nonzero" => true,
        Some(_) => return Err("fill_rule must be \"nonzero\"".to_string()),
    };
    let count = format!("an icon drawing needs 1 to {MAX_ICON_CURVES} curves");
    let list = map
        .get("curves")
        .and_then(Value::as_array)
        .filter(|list| !list.is_empty() && list.len() <= MAX_ICON_CURVES)
        .ok_or(count)?;
    let unreadable = || "an icon drawing has a curve that cannot be read".to_string();
    let inside = |point: &Vec2| {
        [point.x, point.y]
            .iter()
            .all(|n| n.is_finite() && n.abs() <= MAX_COORDINATE)
    };
    let curves = list
        .iter()
        .map(|entry| {
            serde_json::from_value::<CubicCurve>(entry.clone())
                .ok()
                .filter(|c| [&c.p0, &c.c1, &c.c2, &c.p1].into_iter().all(inside))
                .ok_or_else(unreadable)
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(IconDrawing {
        record: icon.clone(),
        drawing_box: drawing_box.clone(),
        fill_rule,
        curves,
    })
}

/// A number as the web editor writes it: a whole one without a fraction.
#[allow(clippy::cast_possible_truncation)]
fn number(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < 9e15 {
        Value::from(value as i64)
    } else {
        Value::from(value)
    }
}

/// A grid as a layer holds it.
#[must_use]
pub fn drawing_box_value(grid: &DrawingBox) -> Value {
    let mut map = Map::new();
    map.insert("width".to_string(), number(grid.width));
    map.insert("height".to_string(), number(grid.height));
    if let Some(width) = grid.line_width {
        map.insert("line_width".to_string(), number(width));
    }
    if grid.line_fixed {
        map.insert("line_fixed".to_string(), Value::Bool(true));
    }
    Value::Object(map)
}

/// Put a drawing on a layer exactly as it says. A label the drawing brings is the layer's; without one the layer's stays.
pub fn apply_icon_drawing(node: &mut Node, drawing: &IconDrawing) {
    let label = drawing
        .record
        .get("label")
        .or_else(|| icon_of(node).and_then(|map| map.get("label")))
        .cloned();
    let mut icon = drawing.record.clone();
    icon.remove("detached");
    icon.remove("label");
    if let Some(label) = label {
        icon.insert("label".to_string(), label);
    }
    node.icon = Some(Value::Object(icon));
    let surface = node.surface.get_or_insert_with(NodeSurface::default);
    surface.network = None;
    surface.curves = Some(drawing.curves.clone());
    surface.drawing_box = Some(Value::Object(drawing.drawing_box.clone()));
    surface.fill_rule = drawing.fill_rule.then(|| Value::from("nonzero"));
}

/// The grid a swap gives a layer: the new one, with the line width the layer had when both are lines.
fn kept_style(from: &DrawingBox, to: DrawingBox) -> DrawingBox {
    let (Some(width), Some(_)) = (from.line_width, to.line_width) else {
        return to;
    };
    DrawingBox {
        line_width: Some(if from.line_fixed {
            width
        } else {
            width * to.width / from.width
        }),
        line_fixed: from.line_fixed,
        ..to
    }
}

/// A swap on an icon layer, and the icon override of an instance: the new drawing, with the line
/// width the layer had.
pub(crate) fn apply_swapped_drawing(node: &mut Node, drawing: &IconDrawing) {
    let from = node.surface.as_ref().and_then(drawing_box_of);
    let to = parse_box(Some(&Value::Object(drawing.drawing_box.clone())));
    let mut next = drawing.clone();
    if let (Some(from), Some(to)) = (from, to)
        && let Value::Object(map) = drawing_box_value(&kept_style(&from, to))
    {
        next.drawing_box = map;
    }
    apply_icon_drawing(node, &next);
}

/// The icon an instance puts in place of the component's. The component's label names the
/// component's icon, so another icon does not take it: a screen reader would hear the old one.
pub(crate) fn apply_instance_icon(node: &mut Node, drawing: &IconDrawing) {
    if let Some(Value::Object(icon)) = node.icon.as_mut()
        && (icon.get("set") != drawing.record.get("set")
            || icon.get("name") != drawing.record.get("name"))
    {
        icon.remove("label");
    }
    apply_swapped_drawing(node, drawing);
}

/// Swap the icon of a layer and keep the rest of it.
///
/// # Errors
/// Returns why the layer or the drawing cannot take part.
pub fn swap_icon(node: &mut Node, drawing: &Value) -> Result<(), String> {
    if let Some(msg) = icon_refusal(node) {
        return Err(msg);
    }
    let drawing = parse_icon_drawing(drawing)?;
    let before_name = icon_of(node)
        .and_then(|map| map.get("name"))
        .and_then(Value::as_str)
        .map(str::to_string);
    apply_swapped_drawing(node, &drawing);
    // A name the person gave stays; the icon's own name follows the icon.
    if before_name.as_deref() == Some(node.name.as_str())
        && let Some(name) = drawing.record.get("name").and_then(Value::as_str)
    {
        node.name = name.to_string();
    }
    Ok(())
}

fn parse_color(value: &Value) -> Result<Paint, String> {
    let part = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_u64)
            .and_then(|n| u8::try_from(n).ok())
            .ok_or_else(|| "a color needs r, g, b and a from 0 to 255".to_string())
    };
    Ok(Paint::Solid {
        r: part("r")?,
        g: part("g")?,
        b: part("b")?,
        a: part("a")?,
    })
}

/// The label a style asks for; `None` takes it away.
fn parse_label(value: &Value) -> Result<Option<String>, String> {
    match value {
        Value::Null => Ok(None),
        Value::String(text) if length(text) <= MAX_ICON_LABEL => {
            Ok(Some(text.trim().to_string()).filter(|text| !text.is_empty()))
        }
        _ => Err(format!(
            "a label is a text of at most {MAX_ICON_LABEL} characters"
        )),
    }
}

/// Color, line width and label of an icon layer.
///
/// # Errors
/// Returns why the layer cannot take the style.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn style_icon(node: &mut Node, style: &Value) -> Result<(), String> {
    if let Some(msg) = icon_refusal(node) {
        return Err(msg);
    }
    let style = style
        .as_object()
        .ok_or_else(|| "an icon style must be an object".to_string())?;
    let given = |key: &str| style.get(key);
    let (color, width, fixed, label) = (
        given("color"),
        given("line_width"),
        given("line_fixed"),
        given("label"),
    );
    if color.is_none() && width.is_none() && fixed.is_none() && label.is_none() {
        return Err("nothing to change".to_string());
    }
    let Some(mut grid) = node.surface.as_ref().and_then(drawing_box_of) else {
        return Err("the layer is not an icon".to_string());
    };
    if width.is_some() || fixed.is_some() {
        let Some(mut line) = grid.line_width else {
            return Err("a filled icon has no line width".to_string());
        };
        if let Some(fixed) = fixed {
            let fixed = fixed
                .as_bool()
                .ok_or_else(|| "line_fixed must be true or false".to_string())?;
            if fixed != grid.line_fixed {
                // The look at the size the layer has now stays.
                let scale = drawing_scale(
                    &grid,
                    f64::from(node.geometry.width),
                    f64::from(node.geometry.height),
                );
                let scale = if scale > 0.0 { scale } else { 1.0 };
                let converted = if fixed { line * scale } else { line / scale };
                line = (converted * 10_000.0).round() / 10_000.0;
                grid.line_fixed = fixed;
            }
        }
        if let Some(width) = width {
            line = width
                .as_f64()
                .ok_or_else(|| "line_width must be a number".to_string())?;
        }
        grid.line_width = Some(line);
        if let Some(msg) = drawing_box_error(Some(&drawing_box_value(&grid))) {
            return Err(msg);
        }
    }
    let color = color.map(parse_color).transpose()?;
    // Fill layers would hide the color of a filled icon; a line is drawn over them.
    if color.is_some()
        && grid.line_width.is_none()
        && node
            .surface
            .as_ref()
            .and_then(|surface| surface.fills.as_ref())
            .is_some_and(|fills| fills.iter().any(|fill| fill.visible))
    {
        return Err("the layer has a fill of its own, which would hide the color".to_string());
    }
    let label = label.map(parse_label).transpose()?;

    if (width.is_some() || fixed.is_some())
        && let Some(surface) = node.surface.as_mut()
    {
        surface.drawing_box = Some(drawing_box_value(&grid));
    }
    if let Some(color) = color {
        node.paint = color;
        if let Some(bindings) = node.token_bindings.as_mut() {
            bindings.fill = None;
            if bindings.is_empty() {
                node.token_bindings = None;
            }
        }
    }
    if let Some(label) = label
        && let Some(Value::Object(map)) = node.icon.as_mut()
    {
        match label {
            Some(text) => map.insert("label".to_string(), Value::from(text)),
            None => map.remove("label"),
        };
    }
    Ok(())
}

/// What draws an icon, as far as a change of it takes the record off the set.
fn redrawn(before: Option<&NodeSurface>, after: Option<&NodeSurface>) -> bool {
    before.and_then(|s| s.curves.as_ref()) != after.and_then(|s| s.curves.as_ref())
        || before.and_then(|s| s.drawing_box.as_ref()) != after.and_then(|s| s.drawing_box.as_ref())
        || before.and_then(|s| s.fill_rule.as_ref()) != after.and_then(|s| s.fill_rule.as_ref())
        || before.and_then(|s| s.network.as_ref()) != after.and_then(|s| s.network.as_ref())
}

/// Marks the record when something other than an icon command redrew the layer.
pub fn mark_redrawn_icon(before: &Node, node: &mut Node) {
    if icon_of(before).is_none_or(|map| map.contains_key("detached")) || icon_of(node).is_none() {
        return;
    }
    if redrawn(before.surface.as_ref(), node.surface.as_ref())
        && let Some(Value::Object(map)) = node.icon.as_mut()
    {
        map.insert("detached".to_string(), Value::Bool(true));
    }
}

fn names_icon_key(key: &str) -> bool {
    // A property key is `<layer>.icon`, not a file name.
    key.rsplit_once('.').map_or(key, |(_, property)| property) == "icon"
}

/// A drawing under a key for an icon. A component property may be named `icon` too; its value is
/// no drawing.
fn swaps_a_drawing(values: &BTreeMap<String, Value>) -> bool {
    values.iter().any(|(key, value)| {
        key.rsplit(['.', '/']).next() == Some("icon")
            && value.as_object().is_some_and(|value| {
                record(value.get("icon")).is_some() && grid(value.get("drawing_box")).is_some()
            })
    })
}

/// Whether a layer needs [`ICONS_FEATURE`].
pub(crate) fn node_uses_icons(node: &Node) -> bool {
    record(node.icon.as_ref()).is_some()
        || node.surface.as_ref().is_some_and(|surface| {
            grid(surface.drawing_box.as_ref()).is_some() || fills_nonzero(surface)
        })
        || swaps_a_drawing(&node.overrides)
}

/// Whether a component needs [`ICONS_FEATURE`], apart from its layers.
pub(crate) fn component_uses_icons(component: &Component) -> bool {
    component
        .overrides_whitelist
        .iter()
        .map(String::as_str)
        .any(names_icon_key)
        || component
            .variants
            .iter()
            .flatten()
            .any(|variant| swaps_a_drawing(&variant.properties))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::from_json;

    /// The cases the web editor's tests read too.
    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/icons-cases.json"
        ))
        .unwrap()
    }

    /// Numbers compared by value: `f32` fields are written as `4.0` here and `4` by the web editor.
    fn same(left: &Value, right: &Value, at: &str) {
        match (left, right) {
            (Value::Number(a), Value::Number(b)) => {
                let (a, b) = (a.as_f64().unwrap(), b.as_f64().unwrap());
                assert!((a - b).abs() < 1e-3, "{at}: {a} is not {b}");
            }
            (Value::Array(a), Value::Array(b)) => {
                assert_eq!(a.len(), b.len(), "{at}");
                for (i, (a, b)) in a.iter().zip(b).enumerate() {
                    same(a, b, &format!("{at}[{i}]"));
                }
            }
            (Value::Object(a), Value::Object(b)) => {
                // An absent key and a `null` say the same about a field.
                let keys = |map: &Map<String, Value>| {
                    map.iter()
                        .filter(|(_, v)| !v.is_null())
                        .map(|(k, _)| k.clone())
                        .collect::<std::collections::BTreeSet<_>>()
                };
                assert_eq!(keys(a), keys(b), "{at}");
                for key in keys(a) {
                    same(&a[&key], &b[&key], &format!("{at}.{key}"));
                }
            }
            _ => assert_eq!(left, right, "{at}"),
        }
    }

    fn document() -> crate::Document {
        from_json(&cases()["document"].to_string()).unwrap()
    }

    fn layer(document: &crate::Document, id: &str) -> Node {
        document.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .unwrap()
            .clone()
    }

    /// The layer as a document file holds it.
    fn written(node: &Node) -> Value {
        serde_json::to_value(node).unwrap()
    }

    fn expected(value: &Value) -> Value {
        written(&serde_json::from_value::<Node>(value.clone()).unwrap())
    }

    #[test]
    fn a_component_property_named_icon_leaves_a_file_as_it_was() {
        let cases = cases();
        let document = from_json(&cases["namedIcon"]["document"].to_string()).unwrap();
        let written = crate::to_json(&document).unwrap();
        let written_value: Value = serde_json::from_str(&written).unwrap();
        assert_eq!(
            written_value["manifest"]["pages"][0]["nodes"][1]["overrides"]["icon"],
            Value::Bool(false)
        );
        assert!(!written.contains(ICONS_FEATURE), "{written}");

        for case in cases["namedIcon"]["keys"].as_array().unwrap() {
            let at = format!("{} under {}", case["name"], case["key"]);
            let icons = case["icons"].as_bool().unwrap();
            let values = BTreeMap::from([(
                case["key"].as_str().unwrap().to_string(),
                case["value"].clone(),
            )]);
            let mut node = document.manifest.pages[0].nodes[1].clone();
            node.overrides.clone_from(&values);
            assert_eq!(node_uses_icons(&node), icons, "{at}");
            let mut component = document.components[0].clone();
            component.variants = Some(vec![crate::ComponentVariant {
                combination: BTreeMap::new(),
                properties: values,
            }]);
            assert_eq!(component_uses_icons(&component), icons, "{at}");
        }
    }

    #[test]
    fn swap_and_style_do_what_the_web_editor_does() {
        let document = document();
        for step in cases()["steps"].as_array().unwrap() {
            let name = step["name"].as_str().unwrap();
            let mut node = layer(&document, step["id"].as_str().unwrap());
            let result = match step.get("swap") {
                Some(drawing) => swap_icon(&mut node, drawing),
                None => style_icon(&mut node, &step["style"]),
            };
            assert_eq!(
                result.err(),
                step["error"].as_str().map(str::to_string),
                "{name}"
            );
            if let Some(after) = step.get("expected") {
                node.parent_id = None;
                same(&written(&node), &expected(after), name);
            }
        }
    }

    #[test]
    #[allow(clippy::cast_possible_truncation)]
    fn a_drawing_is_fitted_as_the_web_editor_fits_it() {
        let document = document();
        for entry in cases()["fits"].as_array().unwrap() {
            let node = layer(&document, entry["id"].as_str().unwrap());
            let (surface, paint) = fit_drawing(
                node.surface.as_ref().unwrap(),
                &node.paint,
                entry["width"].as_f64().unwrap() as f32,
                entry["height"].as_f64().unwrap() as f32,
            )
            .unwrap();
            let after: NodeSurface =
                serde_json::from_value(entry["expected"]["surface"].clone()).unwrap();
            let at = format!("{} at {}", entry["id"], entry["width"]);
            same(
                &serde_json::to_value(&surface).unwrap(),
                &serde_json::to_value(&after).unwrap(),
                &at,
            );
            let paint_after = serde_json::to_value(&paint).unwrap();
            let kind = entry["expected"]["paint"]["kind"].as_str().unwrap();
            assert_eq!(paint == Paint::None, kind == "none", "{at}: {paint_after}");
        }
    }

    #[test]
    fn a_swap_in_an_instance_keeps_the_line_width_of_the_component() {
        let cases = cases();
        for case in cases["instanceSwaps"].as_array().unwrap() {
            let name = &case["name"];
            let mut document = document();
            let surface = document.components[0].nodes[1].surface.as_mut().unwrap();
            surface.drawing_box = Some(case["component"].clone());
            let mut instance = layer(&document, cases["instance"]["id"].as_str().unwrap());
            instance.overrides =
                BTreeMap::from([("mark.icon".to_string(), case["drawing"].clone())]);
            let resolved = crate::components::resolve_instance(
                &document,
                &instance,
                crate::tokens::ArtworkTheme::Light,
            );
            let mark = resolved
                .resolved_nodes
                .iter()
                .find(|item| item.node.id.as_str() == "mark")
                .unwrap();
            let surface = mark.node.surface.as_ref().unwrap();
            same(
                surface.drawing_box.as_ref().unwrap(),
                &case["expected"],
                &name.to_string(),
            );
        }
    }

    #[test]
    fn an_instance_swaps_and_recolors_as_in_the_web_editor() {
        let document = document();
        let cases = cases();
        let instance = layer(&document, cases["instance"]["id"].as_str().unwrap());
        let resolved = crate::components::resolve_instance(
            &document,
            &instance,
            crate::tokens::ArtworkTheme::Light,
        );
        let mark = resolved
            .resolved_nodes
            .iter()
            .find(|item| item.node.id.as_str() == "mark")
            .unwrap();
        let after = expected(&cases["instance"]["expected"]);
        let mut node = mark.node.clone();
        node.parent_id = None;
        node.children = Vec::new();
        let mut actual = written(&node);
        // The resolved layer also keeps the override of its paint; the web editor keeps it elsewhere.
        actual["overrides"] = after["overrides"].clone();
        same(&actual, &after, "mark");
    }

    #[test]
    fn an_instance_takes_the_label_of_the_component_only_with_its_icon() {
        let cases = cases();
        let id = cases["instance"]["id"].as_str().unwrap();
        for (other, own, wanted) in [
            (true, None, None),
            (false, None, Some("Close")),
            (true, Some("Stop"), Some("Stop")),
        ] {
            let mut document = document();
            document.components[0].nodes[1].icon.as_mut().unwrap()["label"] = "Close".into();
            let kept = document.components[0].nodes[1].icon.clone().unwrap();
            let mut instance = layer(&document, id);
            let drawing = instance.overrides.get_mut("mark.icon").unwrap();
            drawing["icon"]["set"] = kept["set"].clone();
            drawing["icon"]["name"] = kept["name"].clone();
            if other {
                drawing["icon"]["name"] = "ring".into();
            }
            if let Some(own) = own {
                drawing["icon"]["label"] = own.into();
            }
            let resolved = crate::components::resolve_instance(
                &document,
                &instance,
                crate::tokens::ArtworkTheme::Light,
            );
            let mark = resolved
                .resolved_nodes
                .iter()
                .find(|item| item.node.id.as_str() == "mark")
                .unwrap();
            let label = mark.node.icon.as_ref().and_then(|icon| icon.get("label"));
            assert_eq!(label.and_then(Value::as_str), wanted, "{other} {own:?}");
        }
    }
}
