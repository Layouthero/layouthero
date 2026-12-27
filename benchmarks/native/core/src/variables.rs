//! V5-F05: the one place where variable values are written onto a layer. Layout, drawing, the
//! exports and the picture for an agent all read the copy made here; the stored layer stays as it
//! was. Gap, padding, radius, fill and the text style have resolvers of their own in `tokens.rs`.
//! Mirrors `variables.ts`.

use crate::Id;
use crate::modes::{ModeMap, modes_at, with_modes_in_force};
use crate::styles::styled_node;
use std::borrow::Cow;
use std::collections::BTreeMap;

use crate::surface::{NodeSurface, Rgba, ShadowEffect};
use crate::surface_tokens::{Slot, color_with_factor, item_token_uses, slot_mut};
use crate::text_runs::{OTHER_BUNDLED, format_runs, parse_text_format};
use crate::text_weight::INTER_FACES;
use crate::{
    ArtworkTheme, Document, MAX_COORDINATE, MIN_LINE_HEIGHT, Node, ProjectFont, TextBody,
    TokenBindingProperty, TypedTokenValue, bound_token_id, carry_list_items,
    effective_artwork_theme, inter_face, is_inter, parse_project_face, project_face,
    resolve_token_in,
};

/// The values this module writes onto a layer.
const VALUE_BINDING_PROPERTIES: [TokenBindingProperty; 19] = [
    TokenBindingProperty::Visible,
    TokenBindingProperty::Width,
    TokenBindingProperty::Height,
    TokenBindingProperty::MinWidth,
    TokenBindingProperty::MaxWidth,
    TokenBindingProperty::MinHeight,
    TokenBindingProperty::MaxHeight,
    TokenBindingProperty::Characters,
    TokenBindingProperty::FontSize,
    TokenBindingProperty::LineHeight,
    TokenBindingProperty::LetterSpacing,
    TokenBindingProperty::ParagraphSpacing,
    TokenBindingProperty::ParagraphIndent,
    TokenBindingProperty::FontFamily,
    TokenBindingProperty::FontWeight,
    TokenBindingProperty::Opacity,
    TokenBindingProperty::Rotation,
    TokenBindingProperty::Shadow,
    TokenBindingProperty::TextCase,
];

/// Values of the tokens already asked for, so that each is resolved once.
pub type ResolvedValues = BTreeMap<String, Option<TypedTokenValue>>;

type Values = BTreeMap<TokenBindingProperty, TypedTokenValue>;

/// Sizes and limits: not below zero.
fn size_in_range(value: f32) -> f32 {
    value.clamp(0.0, MAX_COORDINATE)
}

/// Letter spacing may be negative.
pub(crate) fn length_in_range(value: f32) -> f32 {
    value.clamp(-MAX_COORDINATE, MAX_COORDINATE)
}

pub(crate) fn font_size_in_range(value: f32) -> f32 {
    value.clamp(1.0, MAX_COORDINATE)
}

pub(crate) fn line_height_in_range(value: f32) -> f32 {
    value.clamp(MIN_LINE_HEIGHT, MAX_COORDINATE)
}

/// Space between paragraphs and first-line indent.
fn paragraph_in_range(value: f32) -> f32 {
    #[allow(clippy::cast_possible_truncation)]
    let max = crate::text_layout::MAX_PARAGRAPH_PX as f32;
    value.clamp(0.0, max)
}

/// A whole weight from 1 to 1000; halves go up.
pub(crate) fn weight_in_range(value: f32) -> u16 {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let weight = (value + 0.5).floor().clamp(1.0, 1000.0) as u16;
    weight
}

/// The face a family name and a weight give; `None`: neither the engine nor the project has the
/// family.
pub(crate) fn family_face(family: &str, weight: u16, fonts: &[ProjectFont]) -> Option<String> {
    if is_inter(family) {
        return Some(inter_face(weight).to_string());
    }
    let name = family.trim().to_lowercase();
    OTHER_BUNDLED
        .iter()
        .find(|(id, bundled)| *id == name || bundled.to_lowercase() == name)
        .map(|(id, _)| (*id).to_string())
        .or_else(|| project_face(fonts, family, weight))
}

/// The family and weight of the face a text names; `None`: no such face.
fn face_of<'a>(font_id: &str, fonts: &'a [ProjectFont]) -> Option<(&'a str, u16)> {
    if font_id.is_empty() {
        return Some(("Inter", 400));
    }
    if let Some((_, weight)) = INTER_FACES.iter().find(|(id, _)| *id == font_id) {
        return Some(("Inter", *weight));
    }
    if let Some((_, family)) = OTHER_BUNDLED.iter().find(|(id, _)| *id == font_id) {
        return Some((family, 400));
    }
    let (sha256, weight) = parse_project_face(font_id)?;
    let font = fonts.iter().find(|font| font.sha256 == sha256)?;
    Some((&font.family, font.weight_for(weight)))
}

fn with_items(node: &Node, items: Option<NodeSurface>) -> Cow<'_, Node> {
    match items {
        None => Cow::Borrowed(node),
        Some(surface) => {
            let mut out = node.clone();
            out.surface = Some(surface);
            Cow::Owned(out)
        }
    }
}

/// The modes a layer's values are taken in, and the text that tells two such sets apart.
struct Modes {
    choice: ModeMap,
    key: String,
}

impl Modes {
    fn at(document: &Document, node: &Node) -> Self {
        let choice = modes_at(document, node);
        let mut key = String::new();
        for (collection, mode) in &choice {
            key.extend([" ", collection, "=", mode]);
        }
        Self { choice, key }
    }
}

/// The value a token gives in these modes, asked for once.
fn typed_value(
    document: &Document,
    token_id: &str,
    theme: ArtworkTheme,
    modes: &Modes,
    cache: &mut ResolvedValues,
) -> Option<TypedTokenValue> {
    let key = format!("{token_id}{}", modes.key);
    cache
        .entry(key)
        .or_insert_with(|| {
            let id = Id::parse(token_id).ok()?;
            resolve_token_in(&document.tokens, &id, theme, &modes.choice)
                .ok()
                .map(|resolved| resolved.value)
        })
        .clone()
}

/// `surface` with the colors and widths that its items take from tokens; `None` when no token gives
/// one. The references stay, so that what reads the copy can name the variable.
fn bound_items(
    document: &Document,
    surface: &NodeSurface,
    theme: ArtworkTheme,
    modes: &Modes,
    cache: &mut ResolvedValues,
) -> Option<NodeSurface> {
    let mut out: Option<NodeSurface> = None;
    for used in item_token_uses(surface) {
        let Some(typed) = typed_value(document, &used.token_id, theme, modes, cache) else {
            continue;
        };
        let target = out.get_or_insert_with(|| surface.clone());
        match (slot_mut(target, &used.at, used.property), typed) {
            (Some(Slot::Color { color, factor, .. }), TypedTokenValue::Color(value)) => {
                let value = Rgba {
                    r: value.r,
                    g: value.g,
                    b: value.b,
                    a: value.a,
                };
                *color = color_with_factor(value, *factor);
            }
            (Some(Slot::Width { thickness, .. }), typed) => {
                if let Some(value) = typed.number() {
                    *thickness = size_in_range(value);
                }
            }
            _ => {}
        }
    }
    out
}

/// `node` with the values its variables give it, or `node` itself when no variable sets one. A value
/// that a variable cannot give (no value for the theme) stays as stored.
#[must_use]
pub fn bound_node<'a>(
    document: &Document,
    node: &'a Node,
    theme: ArtworkTheme,
    cache: &mut ResolvedValues,
) -> Cow<'a, Node> {
    // A saved style first: the variables of its items are then taken as those of the layer's own.
    match styled_node(document, node) {
        Cow::Borrowed(node) => values_on(document, node, theme, cache),
        Cow::Owned(styled) => Cow::Owned(values_on(document, &styled, theme, cache).into_owned()),
    }
}

fn values_on<'a>(
    document: &Document,
    node: &'a Node,
    theme: ArtworkTheme,
    cache: &mut ResolvedValues,
) -> Cow<'a, Node> {
    let modes = Modes::at(document, node);
    let items = node
        .surface
        .as_ref()
        .and_then(|surface| bound_items(document, surface, theme, &modes, cache));
    if node.token_bindings.is_none() && node.overrides.is_empty() {
        return with_items(node, items);
    }
    let mut values = Values::new();
    for property in VALUE_BINDING_PROPERTIES {
        let Some(id) = bound_token_id(node, property) else {
            continue;
        };
        if let Some(typed) = typed_value(document, id.as_str(), theme, &modes, cache) {
            values.insert(property, typed);
        }
    }
    if values.is_empty() {
        return with_items(node, items);
    }

    let number = |property| values.get(&property).and_then(TypedTokenValue::number);
    let mut out = node.clone();
    if let Some(surface) = items {
        out.surface = Some(surface);
    }
    if let Some(TypedTokenValue::Boolean(visible)) = values.get(&TokenBindingProperty::Visible) {
        out.visible = *visible;
    }
    if let Some(width) = number(TokenBindingProperty::Width) {
        out.geometry.width = size_in_range(width);
    }
    if let Some(height) = number(TokenBindingProperty::Height) {
        out.geometry.height = size_in_range(height);
    }
    apply_limits(
        &mut out.min.0,
        &mut out.max.0,
        number(TokenBindingProperty::MinWidth),
        number(TokenBindingProperty::MaxWidth),
    );
    apply_limits(
        &mut out.min.1,
        &mut out.max.1,
        number(TokenBindingProperty::MinHeight),
        number(TokenBindingProperty::MaxHeight),
    );
    if let Some(rotation) = number(TokenBindingProperty::Rotation) {
        out.geometry.rotation = length_in_range(rotation);
    }
    // In percent; 100 is what a layer without the field has.
    if let Some(percent) = number(TokenBindingProperty::Opacity) {
        let share = f64::from(percent.clamp(0.0, 100.0)) / 100.0;
        out.opacity = (share < 1.0).then(|| share.into());
    }
    if let Some(TypedTokenValue::Shadow(shadows)) = values.get(&TokenBindingProperty::Shadow) {
        let id = bound_token_id(node, TokenBindingProperty::Shadow);
        let id = id.as_ref().map_or("", crate::Id::as_str);
        // `behind` is the layer's and not the saved shadow's: the layer keeps it where it had a
        // shadow at that position.
        let own = node.surface.as_ref().and_then(|s| s.shadows.as_deref());
        let behind = |index: usize| own.and_then(|list| list.get(index))?.behind;
        let written: Vec<ShadowEffect> = shadows
            .iter()
            .enumerate()
            .map(|(index, shadow)| ShadowEffect {
                id: format!("{id}-{}", index + 1),
                visible: true,
                kind: shadow.kind_name().to_string(),
                blur: shadow.blur,
                spread: shadow.spread,
                offset_x: shadow.offset_x,
                offset_y: shadow.offset_y,
                color: Rgba {
                    r: shadow.color.r,
                    g: shadow.color.g,
                    b: shadow.color.b,
                    a: shadow.color.a,
                },
                color_token: None,
                color_opacity: None,
                behind: behind(index).filter(|behind| *behind && shadow.kind_name() == "outer"),
            })
            .collect();
        out.surface.get_or_insert_default().shadows = (!written.is_empty()).then_some(written);
    }
    if let Some(text) = &node.text {
        out.text = Some(bound_text(document, text, &values));
    }
    Cow::Owned(out)
}

/// A limit of one side. A smallest size above the largest one wins.
fn apply_limits(low: &mut f32, high: &mut f32, min: Option<f32>, max: Option<f32>) {
    if min.is_none() && max.is_none() {
        return;
    }
    if let Some(min) = min {
        *low = size_in_range(min);
    }
    if let Some(max) = max {
        *high = size_in_range(max);
    }
    if *low > *high {
        *high = *low;
    }
}

fn bound_text(document: &Document, text: &TextBody, values: &Values) -> TextBody {
    let number = |property| values.get(&property).and_then(TypedTokenValue::number);
    let string = |property| match values.get(&property) {
        Some(TypedTokenValue::Text(value) | TypedTokenValue::FontFamily(value)) => {
            Some(value.as_str())
        }
        _ => None,
    };
    let mut out = text.clone();

    // Other characters: the ranges may not fit them. The list stays, as when an instance changes a
    // text.
    if let Some(characters) = string(TokenBindingProperty::Characters)
        && characters != text.characters
    {
        out.runs.clear();
        out.extra.remove("runs");
        out.extra.remove("list_items");
        out.list_items = carry_list_items(&text.characters, characters, &text.list_items);
        out.characters = characters.to_string();
    }

    if let Some(size) = number(TokenBindingProperty::FontSize) {
        out.font_size = font_size_in_range(size);
    }
    if let Some(height) = number(TokenBindingProperty::LineHeight) {
        out.line_height = Some(line_height_in_range(height));
        out.extra.remove("line_height");
    }
    if let Some(spacing) = number(TokenBindingProperty::LetterSpacing) {
        out.letter_spacing = Some(length_in_range(spacing));
        out.extra.remove("letter_spacing");
    }
    for (property, key) in [
        (TokenBindingProperty::ParagraphSpacing, "paragraph_spacing"),
        (TokenBindingProperty::ParagraphIndent, "paragraph_indent"),
    ] {
        let Some(value) = number(property).map(paragraph_in_range) else {
            continue;
        };
        let value = (value > 0.0).then_some(value);
        if property == TokenBindingProperty::ParagraphSpacing {
            out.layout.paragraph_spacing = value;
        } else {
            out.layout.paragraph_indent = value;
        }
        out.extra.remove(key);
    }

    // The case of the whole text, over that of single letters.
    if let Some(TypedTokenValue::TextCase(case)) = values.get(&TokenBindingProperty::TextCase) {
        let case = if *case == "none" {
            serde_json::Value::Null
        } else {
            serde_json::Value::String((*case).to_string())
        };
        if let Ok(format) = parse_text_format(&serde_json::json!({ "case": case })) {
            let end = out.characters.chars().count();
            out.runs = format_runs(&out.characters, &out.runs, 0, end, &format);
            out.extra.remove("runs");
        }
    }

    let family = string(TokenBindingProperty::FontFamily);
    let weight = number(TokenBindingProperty::FontWeight);
    if family.is_some() || weight.is_some() {
        // What the layer is set in now; a face that is not there keeps what it is.
        let current = face_of(&text.font_id, &document.fonts);
        if let Some(name) = family.or_else(|| current.map(|(family, _)| family)) {
            let weight = weight.map_or_else(
                || current.map_or(400, |(_, weight)| weight),
                weight_in_range,
            );
            if let Some(face) = family_face(name, weight, &document.fonts) {
                out.font_id = face;
            }
        }
    }
    out
}

/// The document as it is seen with its variables in its artwork theme: every page layer with the
/// values written in. Borrowed when no page layer has a value from a variable. Component layers are
/// left alone: `resolve_instance` sets their values after the overrides of the instance.
#[must_use]
pub fn with_bound_values(document: &Document) -> Cow<'_, Document> {
    // A document with modes is always a copy: each layer carries the modes in force at it.
    let placed = with_modes_in_force(document);
    let theme = effective_artwork_theme(document);
    let mut cache = ResolvedValues::new();
    let mut changed: Vec<(usize, usize, Node)> = Vec::new();
    for (page_index, page) in placed.manifest.pages.iter().enumerate() {
        for (node_index, node) in page.nodes.iter().enumerate() {
            if let Cow::Owned(bound) = bound_node(&placed, node, theme, &mut cache) {
                changed.push((page_index, node_index, bound));
            }
        }
    }
    if changed.is_empty() {
        return placed;
    }
    let mut out = placed.into_owned();
    for (page, node, bound) in changed {
        out.manifest.pages[page].nodes[node] = bound;
    }
    Cow::Owned(out)
}
