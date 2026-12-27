//! V5-F05: the one place where variable values are written onto a layer. Layout, drawing, the
//! exports and the picture for an agent all read the copy made here; the stored layer stays as it
//! was. Gap, padding, radius, fill and the text style have resolvers of their own in `tokens.rs`.
//! Mirrors `variables.ts`.

use std::borrow::Cow;
use std::collections::BTreeMap;

use crate::text_runs::OTHER_BUNDLED;
use crate::text_weight::INTER_FACES;
use crate::{
    ArtworkTheme, Document, MAX_COORDINATE, MIN_LINE_HEIGHT, Node, ProjectFont, TextBody,
    TokenBindingProperty, TypedTokenValue, bound_token_id, carry_list_items,
    effective_artwork_theme, inter_face, is_inter, parse_project_face, project_face, resolve_token,
};

/// The values this module writes onto a layer.
const VALUE_BINDING_PROPERTIES: [TokenBindingProperty; 15] = [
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

/// `node` with the values its variables give it, or `node` itself when no variable sets one. A value
/// that a variable cannot give (no value for the theme) stays as stored.
#[must_use]
pub fn bound_node<'a>(
    document: &Document,
    node: &'a Node,
    theme: ArtworkTheme,
    cache: &mut ResolvedValues,
) -> Cow<'a, Node> {
    if node.token_bindings.is_none() && node.overrides.is_empty() {
        return Cow::Borrowed(node);
    }
    let mut values = Values::new();
    for property in VALUE_BINDING_PROPERTIES {
        let Some(id) = bound_token_id(node, property) else {
            continue;
        };
        let typed = cache.entry(id.as_str().to_string()).or_insert_with(|| {
            resolve_token(&document.tokens, &id, theme)
                .ok()
                .map(|resolved| resolved.value)
        });
        if let Some(typed) = typed {
            values.insert(property, typed.clone());
        }
    }
    if values.is_empty() {
        return Cow::Borrowed(node);
    }

    let number = |property| values.get(&property).and_then(TypedTokenValue::number);
    let mut out = node.clone();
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
        Some(TypedTokenValue::Text(value)) => Some(value.as_str()),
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
    let theme = effective_artwork_theme(document);
    let mut cache = ResolvedValues::new();
    let mut changed: Vec<(usize, usize, Node)> = Vec::new();
    for (page_index, page) in document.manifest.pages.iter().enumerate() {
        for (node_index, node) in page.nodes.iter().enumerate() {
            if let Cow::Owned(bound) = bound_node(document, node, theme, &mut cache) {
                changed.push((page_index, node_index, bound));
            }
        }
    }
    if changed.is_empty() {
        return Cow::Borrowed(document);
    }
    let mut out = document.clone();
    for (page, node, bound) in changed {
        out.manifest.pages[page].nodes[node] = bound;
    }
    Cow::Owned(out)
}
