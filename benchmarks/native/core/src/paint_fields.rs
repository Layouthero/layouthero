//! The paint fields of 0.2.5 that are bound to a kind of layer: a frame that does not clip
//! (`paint.clip.1`), a stroke of chosen sides, with dashes fitted to the corners or a paint of its
//! own (`paint.strokes.2`), and a surface drawn on the letters of a text or over a picture
//! (`paint.on-content.1`). Mirrors `paintFields.ts`.

use crate::surface::{BLEND_MODES, BlurEffect, NodeSurface, Rgba};
use crate::{Component, Document, Node, NodeKind, ValidationError};

pub const PAINT_STROKES_FEATURE: &str = "paint.strokes.2";
pub const PAINT_CLIP_FEATURE: &str = "paint.clip.1";
pub const PAINT_ON_CONTENT_FEATURE: &str = "paint.on-content.1";
pub const PAGE_CANVAS_FEATURE: &str = "page.canvas.1";
pub const PAINT_TEXT_EFFECTS_FEATURE: &str = "paint.on-content.2";
pub const PAINT_BLEND_FEATURE: &str = "paint.blend.2";
pub const PAINT_EFFECTS_FEATURE: &str = "paint.effects.2";

/// `skip_serializing_if` of [`Node::clip_content`]: clipping is never written.
#[must_use]
pub fn clips_by_default(clip: &Option<bool>) -> bool {
    *clip != Some(false)
}

impl Node {
    /// Whether the layer cuts what is inside it at its edge.
    #[must_use]
    pub fn clips_content(&self) -> bool {
        self.kind == NodeKind::Frame && self.clip_content != Some(false)
    }
}

fn follows_path(surface: &NodeSurface) -> bool {
    surface.path_open == Some(true)
        || surface.curves.as_ref().is_some_and(|c| !c.is_empty())
        || surface.network.is_some()
}

/// Which layer may hold which paint field.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when the kind of the layer cannot draw a field it has.
pub fn validate_paint_fields(node: &Node) -> Result<(), ValidationError> {
    let refuse = |what: &str| {
        Err(ValidationError::InvalidFormat(format!(
            "node {}: {what}",
            node.id
        )))
    };
    if node.clip_content.is_some() && node.kind != NodeKind::Frame {
        return refuse("clip_content is only for a frame");
    }
    if node
        .fill_color_opacity
        .is_some_and(|factor| !(0.0..=1.0).contains(&factor))
    {
        return refuse("fill_color_opacity must be a number from 0 to 1");
    }
    let Some(surface) = &node.surface else {
        return Ok(());
    };
    let sided = matches!(
        node.kind,
        NodeKind::Frame | NodeKind::Rect | NodeKind::Image
    );
    for stroke in surface.strokes.iter().flatten() {
        if (stroke.sides.is_some() || stroke.dash_fit.is_some())
            && (!sided || follows_path(surface))
        {
            return refuse(
                "stroke sides and fitted dashes are only for frames, rectangles and images",
            );
        }
    }
    let shadows = surface.shadows.as_deref().unwrap_or_default();
    if node.kind != NodeKind::Image
        && follows_path(surface)
        && shadows.iter().any(|s| s.behind == Some(true))
    {
        return refuse("only a box casts a shadow behind itself");
    }
    if surface.on_content.is_none() {
        return Ok(());
    }
    if !matches!(
        node.kind,
        NodeKind::Text | NodeKind::Image | NodeKind::Instance
    ) {
        return refuse("surface.on_content is only for a text, image or instance layer");
    }
    if node.kind == NodeKind::Instance {
        let drawn = surface.fills.as_ref().is_some_and(|f| !f.is_empty())
            || surface.strokes.as_ref().is_some_and(|s| !s.is_empty())
            || shadows.iter().any(|s| s.visible)
            || surface.blurs().any(BlurEffect::draws);
        if drawn {
            return refuse("an instance takes only a blend mode");
        }
    }
    if node.kind != NodeKind::Text {
        return Ok(());
    }
    if surface.strokes.iter().flatten().any(|s| !s.dash.is_empty()) {
        return refuse("letters have no dashed outline");
    }
    // Neither has a counterpart for letters in CSS.
    let mut seen = shadows.iter().filter(|s| s.visible);
    if seen.clone().any(|s| s.spread != 0.0) {
        return refuse("a shadow of letters has no spread");
    }
    if seen.any(|s| s.behind == Some(true)) {
        return refuse("a shadow of letters lies behind them already");
    }
    if surface
        .blurs()
        .any(|blur| blur.kind == "background" && blur.draws())
    {
        return refuse("letters cannot blur what is behind them");
    }
    Ok(())
}

/// The surface of the layer that stands for an instance: that of its component's root, with the blend
/// mode the instance means (`on_content`). An older file may hold one on an instance that nothing drew;
/// it stays without an effect.
#[must_use]
pub fn instance_surface(instance: &Node, root: &Node) -> Option<NodeSurface> {
    let Some(blend) = instance
        .surface
        .as_ref()
        .filter(|s| s.on_content == Some(true))
        .and_then(|s| s.blend.clone())
    else {
        return root.surface.clone();
    };
    let mut surface = root.surface.clone().unwrap_or_default();
    // Letters mix once they are marked; what an unmarked text holds was never drawn and stays out.
    if root.kind == NodeKind::Text && surface.on_content != Some(true) {
        surface.fills = None;
        surface.strokes = None;
        surface.shadows = None;
        surface.blur = None;
        surface.more_blur = None;
        surface.on_content = Some(true);
    }
    surface.blend = Some(blend);
    Some(surface)
}

pub(crate) fn node_uses_stroke_fields(node: &Node) -> bool {
    node.surface.as_ref().is_some_and(|surface| {
        surface.strokes.iter().flatten().any(|stroke| {
            stroke.sides.as_ref().is_some_and(|s| s.len() < 4)
                || stroke.dash_fit.is_some()
                || stroke.paint.is_some()
        })
    })
}

/// Whether the layer blends with one of the modes of `paint.blend.2`.
pub(crate) fn node_uses_added_blend(node: &Node) -> bool {
    let added = |mode: &str| !matches!(mode, "multiply" | "screen") && BLEND_MODES.contains(&mode);
    node.surface.as_ref().is_some_and(|surface| {
        surface.fills.iter().flatten().any(|f| added(&f.blend))
            || surface.blend.as_ref().is_some_and(|b| added(&b.mode))
    })
}

pub(crate) fn node_uses_added_effects(node: &Node) -> bool {
    node.surface.as_ref().is_some_and(|surface| {
        surface
            .shadows
            .iter()
            .flatten()
            .any(|s| s.behind == Some(true))
            || surface.more_blur.as_ref().is_some_and(|m| !m.is_empty())
            || surface.blurs().any(|blur| blur.progressive.is_some())
    })
}

/// A text whose letters cast a shadow, blur or blend, or an instance that blends.
pub(crate) fn node_uses_text_effects(node: &Node) -> bool {
    if node.kind == NodeKind::Instance {
        return node
            .surface
            .as_ref()
            .is_some_and(|surface| surface.on_content == Some(true));
    }
    node.kind == NodeKind::Text
        && node.surface.as_ref().is_some_and(|surface| {
            surface.on_content == Some(true)
                && (surface.shadows.iter().flatten().any(|s| s.visible)
                    || surface.blurs().any(BlurEffect::draws)
                    || surface.blend.as_ref().is_some_and(|b| b.mode != "normal"))
        })
}

pub(crate) fn node_uses_clip_off(node: &Node) -> bool {
    node.clip_content == Some(false)
}

pub(crate) fn node_uses_on_content(node: &Node) -> bool {
    node.surface.as_ref().is_some_and(|surface| {
        surface.on_content == Some(true)
            && (surface.fills.as_ref().is_some_and(|f| !f.is_empty())
                || surface.strokes.as_ref().is_some_and(|s| !s.is_empty()))
    })
}

/// A canvas color lies behind the frames, so it is opaque. Mirrors `canvasColorError`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when the color is see-through.
pub fn validate_canvas_color(color: Option<Rgba>) -> Result<(), ValidationError> {
    match color {
        Some(color) if color.a != 255 => Err(ValidationError::InvalidFormat(
            "a canvas color is opaque".to_owned(),
        )),
        _ => Ok(()),
    }
}

pub(crate) fn document_uses_canvas_color(document: &Document) -> bool {
    document
        .manifest
        .pages
        .iter()
        .any(|page| page.canvas_color.is_some())
}

/// None of the paint fields lives on a component itself; its layers are looked at.
pub(crate) fn no_component_field(_: &Component) -> bool {
    false
}

/// Leaves out of `surface`, a copy that the caller owns, what a layer of this kind cannot hold, as
/// `validate_paint_fields` says: what a saved style gives is made for any layer. Mirrors `fitPaintFields`.
pub(crate) fn fit_paint_fields(surface: &mut NodeSurface, kind: NodeKind) {
    let path = follows_path(surface);
    if kind == NodeKind::Text {
        for stroke in surface.strokes.iter_mut().flatten() {
            stroke.dash.clear();
        }
        // Letters cast a shadow with no spread, behind them as it is, and blur nothing that is behind them.
        for shadow in surface.shadows.iter_mut().flatten() {
            shadow.spread = 0.0;
        }
        let mut blurs: Vec<BlurEffect> = Vec::new();
        if let Some(blur) = &surface.blur {
            blurs.push(blur.clone());
        }
        blurs.extend(surface.more_blur.iter().flatten().cloned());
        let mut blurs = blurs.into_iter().filter(|blur| blur.kind != "background");
        surface.blur = blurs.next();
        let rest: Vec<BlurEffect> = blurs.collect();
        surface.more_blur = if rest.is_empty() { None } else { Some(rest) };
    }
    let sided = matches!(kind, NodeKind::Frame | NodeKind::Rect | NodeKind::Image);
    if !sided || path {
        for stroke in surface.strokes.iter_mut().flatten() {
            stroke.sides = None;
            stroke.dash_fit = None;
        }
    }
    if kind == NodeKind::Text || (kind != NodeKind::Image && path) {
        for shadow in surface.shadows.iter_mut().flatten() {
            shadow.behind = None;
        }
    }
}

impl NodeSurface {
    /// The surface as commands write it: four chosen sides are none, and drawing on content with
    /// nothing to draw is none. Mirrors `normalizedPaintFields`.
    pub fn normalize_paint_fields(&mut self) {
        for stroke in self.strokes.iter_mut().flatten() {
            if stroke.sides.as_ref().is_some_and(|sides| sides.len() == 4) {
                stroke.sides = None;
            }
        }
        for shadow in self.shadows.iter_mut().flatten() {
            if shadow.behind == Some(false) {
                shadow.behind = None;
            }
        }
        if self.more_blur.as_ref().is_some_and(Vec::is_empty) {
            self.more_blur = None;
        }
        if self.on_content == Some(true)
            && self.fills.as_ref().is_none_or(Vec::is_empty)
            && self.strokes.as_ref().is_none_or(Vec::is_empty)
            && self.shadows.as_ref().is_none_or(Vec::is_empty)
            && self.blur.is_none()
            && self.blend.is_none()
        {
            self.on_content = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{from_json, to_json, validate_strict};
    use serde_json::{Value, json};

    /// The minimal document, its only layer of the given kind with the given keys.
    fn document(kind: &str, keys: &Value) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = &mut doc["manifest"]["pages"][0]["nodes"][0];
        node["kind"] = json!(kind);
        if kind == "text" {
            node["text"] =
                json!({"characters": "Words", "font_size": 16, "font_id": "noto-sans-latin-400"});
        }
        for (key, value) in keys.as_object().unwrap() {
            node[key] = value.clone();
        }
        doc
    }

    fn loaded(kind: &str, keys: &Value) -> Result<Value, String> {
        let document = from_json(&document(kind, keys).to_string()).map_err(|e| e.to_string())?;
        validate_strict(&document).map_err(|e| e.to_string())?;
        Ok(serde_json::from_str(&to_json(&document).unwrap()).unwrap())
    }

    fn stroke(extra: &Value) -> Value {
        let mut stroke = json!({"id": "s1", "visible": true, "thickness": 2.0, "align": "inner",
            "cap": "butt", "join": "miter", "dash": [], "color": {"r": 0, "g": 0, "b": 0, "a": 255}});
        for (key, value) in extra.as_object().unwrap() {
            stroke[key] = value.clone();
        }
        stroke
    }

    fn gradient() -> Value {
        json!({"kind": "gradient", "gradient": {"kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0,
            "stops": [{"id": "a", "offset": 0.0, "color": {"r": 0, "g": 0, "b": 0, "a": 255}},
                      {"id": "b", "offset": 1.0, "color": {"r": 255, "g": 255, "b": 255, "a": 255}}]}})
    }

    fn fills() -> Value {
        json!([{"id": "f1", "visible": true, "opacity": 1.0, "blend": "normal", "paint": gradient()}])
    }

    /// The table that the TypeScript core reads too.
    #[test]
    fn both_cores_accept_and_refuse_the_same_paint_fields() {
        let cases: Vec<Value> = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/paint-field-cases.json"
        ))
        .unwrap();
        let wrong: Vec<&str> = cases
            .iter()
            .filter(|case| {
                let loads = loaded(case["kind"].as_str().unwrap(), &case["keys"]).is_ok();
                loads != case["ok"].as_bool().unwrap()
            })
            .map(|case| case["name"].as_str().unwrap())
            .collect();
        assert_eq!(wrong, Vec::<&str>::new());
    }

    #[test]
    fn the_new_keys_are_kept_and_clipping_is_never_written() {
        for (kind, keys) in [
            ("frame", json!({"clip_content": false})),
            (
                "rect",
                json!({"surface": {"strokes": [stroke(&json!({"sides": ["top", "left"], "dash": [4.0, 2.0], "dash_fit": "corners"}))]}}),
            ),
            (
                "ellipse",
                json!({"surface": {"strokes": [stroke(&json!({"paint": gradient()}))]}}),
            ),
            (
                "text",
                json!({"surface": {"on_content": true, "fills": fills(), "strokes": [stroke(&json!({"align": "outer"}))]}}),
            ),
            (
                "image",
                json!({"surface": {"on_content": true, "fills": fills()}}),
            ),
        ] {
            let out = loaded(kind, &keys).unwrap();
            let node = &out["manifest"]["pages"][0]["nodes"][0];
            for (key, value) in keys.as_object().unwrap() {
                if key == "surface" {
                    for (name, part) in value.as_object().unwrap() {
                        assert_eq!(&node["surface"][name], part, "{kind} {name}");
                    }
                } else {
                    assert_eq!(&node[key], value, "{kind} {key}");
                }
            }
        }
        let out = loaded("frame", &json!({"clip_content": true})).unwrap();
        assert!(
            out["manifest"]["pages"][0]["nodes"][0]
                .get("clip_content")
                .is_none()
        );
    }

    #[test]
    fn a_value_that_cannot_be_drawn_refuses_the_file() {
        let sided = |extra: Value| json!({"surface": {"strokes": [stroke(&extra)]}});
        let on = |surface: Value| {
            let mut surface = surface;
            surface["on_content"] = json!(true);
            json!({"surface": surface})
        };
        for (kind, keys, word) in [
            ("rect", json!({"clip_content": false}), "clip_content"),
            ("frame", json!({"clip_content": "no"}), "boolean"),
            ("rect", sided(json!({"sides": []})), "sides"),
            ("rect", sided(json!({"sides": ["left", "top"]})), "sides"),
            ("rect", sided(json!({"sides": ["top", "top"]})), "sides"),
            ("rect", sided(json!({"sides": ["middle"]})), "variant"),
            (
                "rect",
                sided(json!({"dash": [4.0, 2.0], "dash_fit": "ends"})),
                "dash_fit",
            ),
            ("rect", sided(json!({"dash_fit": "corners"})), "dash_fit"),
            ("ellipse", sided(json!({"sides": ["top"]})), "sides"),
            ("text", sided(json!({"sides": ["top"]})), "sides"),
            (
                "rect",
                sided(
                    json!({"paint": {"kind": "solid", "color": {"r": 0, "g": 0, "b": 0, "a": 255}}}),
                ),
                "paint",
            ),
            (
                "rect",
                sided(json!({"paint": {"kind": "video"}})),
                "variant",
            ),
            (
                "rect",
                on(json!({"fills": fills()})),
                "text, image or instance",
            ),
            (
                "frame",
                on(json!({"fills": fills()})),
                "text, image or instance",
            ),
            (
                "text",
                on(json!({"strokes": [stroke(&json!({"dash": [2.0, 2.0]}))]})),
                "dashed",
            ),
            (
                "text",
                on(
                    json!({"fills": fills(), "shadows": [{"id": "a", "visible": true, "kind": "outer", "blur": 4.0,
                    "spread": 2.0, "offset_x": 0.0, "offset_y": 2.0, "color": {"r": 0, "g": 0, "b": 0, "a": 255}}]}),
                ),
                "spread",
            ),
            (
                "text",
                on(json!({"fills": fills(), "blur": {"kind": "background", "radius": 4.0}})),
                "behind",
            ),
            (
                "text",
                json!({"surface": {"on_content": false, "fills": fills()}}),
                "on_content",
            ),
        ] {
            let error = loaded(kind, &keys).expect_err(&format!("{kind} {keys}"));
            assert!(error.contains(word), "{kind} {keys}: {error}");
        }
    }

    #[test]
    fn a_page_keeps_an_opaque_canvas_color_declares_it_and_refuses_the_rest() {
        let with = |color: &Value| {
            let mut doc = document("rect", &json!({}));
            doc["manifest"]["pages"][0]["canvas_color"] = color.clone();
            from_json(&doc.to_string())
                .map_err(|e| e.to_string())
                .and_then(|d| {
                    validate_strict(&d).map_err(|e| e.to_string())?;
                    Ok(serde_json::from_str::<Value>(&to_json(&d).unwrap()).unwrap())
                })
        };
        let grey = json!({"r": 30, "g": 31, "b": 36, "a": 255});
        let out = with(&grey).unwrap();
        assert_eq!(out["manifest"]["pages"][0]["canvas_color"], grey);
        assert_eq!(
            out["manifest"]["required_features"],
            json!(["page.canvas.1"])
        );
        for bad in [
            json!(null),
            json!("#1E1F24"),
            json!({"r": 30, "g": 31, "b": 36, "a": 128}),
            json!({"r": 256, "g": 31, "b": 36, "a": 255}),
        ] {
            assert!(with(&bad).is_err(), "{bad}");
        }
    }
}
