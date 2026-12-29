//! V5-F05 (0.3.2): saved styles (`styles.saved.1`). Mirrors `styles.ts`.

use std::borrow::Cow;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::surface::{BlurEffect, CornerRadii, FillLayer, NodeSurface, ShadowEffect, StrokeLayer};
use crate::surface_tokens::{ItemTokenProperty, item_token_uses};
use crate::{
    Document, Id, Node, NodeKind, Paint, TokenBindingProperty, TokenKind, ValidationError,
};

pub const MAX_STYLES: usize = 1000;
const APPEARANCE: &str = "appearance";
const EFFECTS: &str = "effects";

/// An appearance holds fills, strokes, shadows and blurs together; an effect style shadows and blurs only.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SavedStyle {
    pub id: Id,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `appearance` or `effects`. Another word is read and refused by name, so that nothing is dropped.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fills: Option<Vec<FillLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strokes: Option<Vec<StrokeLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadows: Option<Vec<ShadowEffect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blur: Option<BlurEffect>,
    /// The blurs after the first one, as on a layer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more_blur: Option<Vec<BlurEffect>>,
    /// The corners of a layer, as on a layer; only an appearance style holds them (`styles.corners.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corners: Option<CornerRadii>,
}

impl SavedStyle {
    /// Its items as a surface holds them.
    #[must_use]
    pub fn items(&self) -> NodeSurface {
        NodeSurface {
            fills: self.fills.clone(),
            strokes: self.strokes.clone(),
            shadows: self.shadows.clone(),
            blur: self.blur.clone(),
            more_blur: self.more_blur.clone(),
            corners: self.corners.clone(),
            ..NodeSurface::default()
        }
    }
}

/// The two styles a layer may name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StyleField {
    Style,
    EffectStyle,
}

fn style_of<'a>(document: &'a Document, id: Option<&String>, kind: &str) -> Option<&'a SavedStyle> {
    let id = id?;
    document
        .styles
        .iter()
        .find(|style| style.id.as_str() == id && style.kind == kind)
}

struct Styled {
    paint: Paint,
    surface: Option<NodeSurface>,
    appearance: bool,
    corners: bool,
}

/// The paint and the surface that the styles of a layer give it; `None`: it names none.
fn styled(document: &Document, node: &Node) -> Option<Styled> {
    let appearance = style_of(document, node.style.as_ref(), APPEARANCE);
    let effects = style_of(document, node.effect_style.as_ref(), EFFECTS);
    if appearance.is_none() && effects.is_none() {
        return None;
    }
    let mut surface = drawn_surface(node);
    let mut paint = node.paint.clone();
    let mut corners = false;
    if let Some(style) = appearance {
        let own_fills = node.surface.as_ref().is_some_and(|surface| {
            surface
                .fills
                .as_ref()
                .is_some_and(|fills| !fills.is_empty())
        });
        // A text and an ellipse draw no corners of their own; every other layer takes the style's,
        // as it takes a surface's corners today.
        if style.corners.is_some() && !matches!(node.kind, NodeKind::Text | NodeKind::Ellipse) {
            surface.corners.clone_from(&style.corners);
            corners = true;
        }
        surface.fills.clone_from(&style.fills);
        surface.strokes.clone_from(&style.strokes);
        surface.shadows.clone_from(&style.shadows);
        surface.blur.clone_from(&style.blur);
        surface.more_blur.clone_from(&style.more_blur);
        // On a text the fills paint the letters; on a picture they lie over it, unless it has fills under it.
        let over_picture = node.kind == NodeKind::Image
            && style.fills.as_ref().is_some_and(|fills| !fills.is_empty())
            && !own_fills;
        if node.kind == NodeKind::Text || over_picture {
            surface.on_content = Some(true);
        } else if node.kind != NodeKind::Image {
            paint = Paint::None;
        }
    }
    if let Some(style) = effects {
        surface.shadows.clone_from(&style.shadows);
        surface.blur.clone_from(&style.blur);
        surface.more_blur.clone_from(&style.more_blur);
    }
    crate::paint_fields::fit_paint_fields(&mut surface, node.kind);
    // Letters draw what is theirs only when they are marked.
    if node.kind == NodeKind::Text
        && (surface
            .shadows
            .as_ref()
            .is_some_and(|shadows| !shadows.is_empty())
            || surface.blur.is_some())
    {
        surface.on_content = Some(true);
    }
    Some(Styled {
        paint,
        surface: normalized(surface),
        appearance: appearance.is_some(),
        corners,
    })
}

/// The surface of a layer without what nothing draws: all an unmarked text holds. Mirrors `drawnSurface`.
fn drawn_surface(node: &Node) -> NodeSurface {
    if node.kind != NodeKind::Text
        || node
            .surface
            .as_ref()
            .is_some_and(|surface| surface.on_content == Some(true))
    {
        return node.surface.clone().unwrap_or_default();
    }
    let mut surface = node.surface.clone().unwrap_or_default();
    surface.fills = None;
    surface.strokes = None;
    surface.shadows = None;
    surface.blur = None;
    surface.more_blur = None;
    surface.blend = None;
    surface
}

/// A surface without empty lists; `None` when nothing is left. Mirrors `normalizedSurface`.
fn normalized(mut surface: NodeSurface) -> Option<NodeSurface> {
    surface.fills = surface.fills.filter(|list| !list.is_empty());
    surface.strokes = surface.strokes.filter(|list| !list.is_empty());
    surface.shadows = surface.shadows.filter(|list| !list.is_empty());
    surface.curves = surface.curves.filter(|list| !list.is_empty());
    surface.path_open = surface.path_open.filter(|open| *open);
    surface.on_content = surface.on_content.filter(|on| *on);
    surface.normalize_paint_fields();
    Some(surface).filter(|surface| *surface != NodeSurface::default())
}

/// The layer as its styles make it look; the layer itself when it names none. The stored layer is not changed.
#[must_use]
pub fn styled_node<'a>(document: &Document, node: &'a Node) -> Cow<'a, Node> {
    let Some(given) = styled(document, node) else {
        return Cow::Borrowed(node);
    };
    let mut out = node.clone();
    out.paint = given.paint;
    out.surface = given.surface;
    // What the style covers, no variable of the layer paints over.
    if given.appearance {
        out.fill_color_opacity = None;
    }
    if let Some(bindings) = &mut out.token_bindings {
        bindings.set(TokenBindingProperty::Shadow, None);
        if given.appearance {
            bindings.set(TokenBindingProperty::Fill, None);
        }
        // The style's corners are the layer's now; a radius variable would paint over them.
        if given.corners {
            bindings.set(TokenBindingProperty::Radius, None);
        }
    }
    Cow::Owned(out)
}

/// Takes styles off a layer and leaves it looking as it did.
pub fn detach_styles(document: &Document, node: &mut Node, fields: &[StyleField]) {
    if let Some(seen) = styled(document, node) {
        // Where the letters are marked from now on, what nothing drew stays out.
        let mut surface = if seen
            .surface
            .as_ref()
            .is_some_and(|surface| surface.on_content == Some(true))
        {
            drawn_surface(node)
        } else {
            node.surface.clone().unwrap_or_default()
        };
        let from = seen.surface.unwrap_or_default();
        let has_appearance = style_of(document, node.style.as_ref(), APPEARANCE).is_some();
        if fields.contains(&StyleField::Style) && has_appearance {
            surface.fills.clone_from(&from.fills);
            surface.strokes.clone_from(&from.strokes);
            surface.on_content = from.on_content;
            // The corners came from the style only when it gave them (`seen.corners`);
            // a style with no corners leaves the layer's own corners and radius variable alone.
            if seen.corners {
                surface.corners.clone_from(&from.corners);
            }
            node.paint = seen.paint;
            node.fill_color_opacity = None;
            if let Some(bindings) = &mut node.token_bindings {
                bindings.set(TokenBindingProperty::Fill, None);
                if seen.corners {
                    bindings.set(TokenBindingProperty::Radius, None);
                }
            }
        }
        // The shadows and the blur come from the effect style where there is one, else from the appearance.
        let effects = if style_of(document, node.effect_style.as_ref(), EFFECTS).is_some() {
            StyleField::EffectStyle
        } else {
            StyleField::Style
        };
        if fields.contains(&effects) {
            surface.shadows = from.shadows;
            surface.blur = from.blur;
            surface.more_blur = from.more_blur;
            if node.kind == NodeKind::Text {
                surface.on_content = from.on_content;
            }
        }
        node.surface = normalized(surface);
    }
    for field in fields {
        match field {
            StyleField::Style => node.style = None,
            StyleField::EffectStyle => node.effect_style = None,
        }
    }
}

fn invalid(message: String) -> ValidationError {
    ValidationError::InvalidFormat(message)
}

/// What the styles of a document, and the layers that name them, must satisfy.
pub(crate) fn validate_styles(document: &Document) -> Result<(), ValidationError> {
    if document.styles.len() > MAX_STYLES {
        return Err(invalid(format!(
            "a document has at most {MAX_STYLES} styles"
        )));
    }
    let tokens: BTreeMap<&str, TokenKind> = document
        .tokens
        .iter()
        .map(|token| (token.id.as_str(), token.kind))
        .collect();
    let mut known: BTreeMap<&str, &SavedStyle> = BTreeMap::new();
    for style in &document.styles {
        let name = &style.name;
        if name.trim().is_empty() {
            return Err(invalid(format!("style {} needs a name", style.id)));
        }
        if style.kind != APPEARANCE && style.kind != EFFECTS {
            return Err(invalid(format!(
                "style '{name}': kind '{}' is not known to this version",
                style.kind
            )));
        }
        if style.kind == EFFECTS && (style.fills.is_some() || style.strokes.is_some()) {
            return Err(invalid(format!(
                "style '{name}': an effect style holds shadows and blur only"
            )));
        }
        if style.kind == EFFECTS && style.corners.is_some() {
            return Err(invalid(format!(
                "style '{name}': an effect style holds shadows and blur only, not corners"
            )));
        }
        let items = style.items();
        crate::surface::validate_style_items(&items)
            .map_err(|message| invalid(format!("style '{name}': {message}")))?;
        for used in item_token_uses(&items) {
            let id = Id::parse(&used.token_id)?;
            let kind = *tokens
                .get(used.token_id.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(id.clone()))?;
            let fits = match used.property {
                ItemTokenProperty::Color => kind == TokenKind::Color,
                ItemTokenProperty::Width => TokenBindingProperty::Width.accepts(kind),
            };
            if !fits {
                return Err(ValidationError::AliasTypeMismatch(id));
            }
        }
        known.insert(style.id.as_str(), style);
    }
    let pages = document.manifest.pages.iter().flat_map(|page| &page.nodes);
    let components = document
        .components
        .iter()
        .flat_map(|component| &component.nodes);
    for node in pages.chain(components) {
        for (named, kind, article) in [
            (&node.style, APPEARANCE, "an appearance"),
            (&node.effect_style, EFFECTS, "an effect"),
        ] {
            let Some(id) = named else { continue };
            let Some(style) = known.get(id.as_str()) else {
                return Err(invalid(format!(
                    "layer '{}' names the unknown style {id}",
                    node.name
                )));
            };
            if style.kind != kind {
                return Err(invalid(format!(
                    "layer '{}': '{}' is not {article} style",
                    node.name, style.name
                )));
            }
        }
    }
    Ok(())
}
