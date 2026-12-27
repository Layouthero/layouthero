//! V5-F05: which documents need `tokens.types.1` and `tokens.bindings.2`.
//! Mirrors `variableFeatures.ts`.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::surface_tokens::{has_color_factor, item_token_uses};
use crate::{Component, Document, Node, TokenBindingProperty, TokenKind};

pub const TOKEN_TYPES_FEATURE: &str = "tokens.types.1";
pub const TOKEN_BINDINGS_FEATURE: &str = "tokens.bindings.2";
pub const TOKEN_TYPES_2_FEATURE: &str = "tokens.types.2";
pub const TOKEN_BINDINGS_3_FEATURE: &str = "tokens.bindings.3";

type Kinds<'a> = BTreeMap<&'a str, TokenKind>;

/// Every stored layer: of pages, components and the releases of libraries.
fn layers(document: &Document) -> impl Iterator<Item = &Node> {
    let releases = document
        .library
        .iter()
        .flat_map(|library| library.releases.iter())
        .flat_map(|release| release.components.iter());
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .chain(
            document
                .components
                .iter()
                .chain(releases)
                .flat_map(|component| component.nodes.iter()),
        )
}

/// A token of a new kind, or a color with a factor of its own.
pub(crate) fn document_uses_token_types_2(document: &Document) -> bool {
    let factor = |node: &Node| {
        node.fill_color_opacity.is_some() || node.surface.as_ref().is_some_and(has_color_factor)
    };
    layers(document).any(factor)
        || document.tokens.iter().any(|token| {
            matches!(
                token.kind,
                TokenKind::Shadow
                    | TokenKind::FontFamily
                    | TokenKind::FontWeight
                    | TokenKind::TextCase
            )
        })
}

pub(crate) fn document_uses_variable_types(document: &Document) -> bool {
    document.tokens.iter().any(|token| {
        matches!(
            token.kind,
            TokenKind::Number | TokenKind::Text | TokenKind::Boolean
        )
    })
}

/// Whether a property and its token need the feature that asks.
type IsNew<'a> = &'a dyn Fn(TokenBindingProperty, Option<&str>) -> bool;

/// Whether `tokens.bindings.3` added the property.
fn added_by_3(property: TokenBindingProperty) -> bool {
    let at = |wanted| {
        TokenBindingProperty::ALL
            .iter()
            .position(|candidate| *candidate == wanted)
    };
    at(property) >= at(TokenBindingProperty::Opacity)
}

/// Whether the property took no such token before `tokens.bindings.2`.
fn added_by_2(kinds: &Kinds, property: TokenBindingProperty, token: Option<&str>) -> bool {
    let former = match property {
        TokenBindingProperty::Fill | TokenBindingProperty::Typography => return false,
        TokenBindingProperty::Gap | TokenBindingProperty::Padding => TokenKind::Spacing,
        TokenBindingProperty::Radius => TokenKind::Radius,
        _ => return !added_by_3(property),
    };
    token
        .and_then(|id| kinds.get(id))
        .is_some_and(|kind| *kind != former)
}

/// A key such as `label.token_bindings.width` and the override stored under it.
fn key_is_new(is_new: IsNew, key: &str, value: Option<&Value>) -> bool {
    key.contains("token_bindings.")
        && key
            .rsplit('.')
            .next()
            .and_then(TokenBindingProperty::parse)
            .is_some_and(|property| {
                let token = value
                    .and_then(|value| value.get("token_id"))
                    .and_then(Value::as_str);
                is_new(property, token)
            })
}

fn node_is_new(is_new: IsNew, node: &Node) -> bool {
    node.token_bindings.as_ref().is_some_and(|bindings| {
        bindings
            .ids()
            .any(|(property, id)| is_new(property, Some(id.as_str())))
    }) || node
        .overrides
        .iter()
        .any(|(key, value)| key_is_new(is_new, key, Some(value)))
}

fn component_is_new(is_new: IsNew, component: &Component) -> bool {
    component
        .overrides_whitelist
        .iter()
        .any(|key| key_is_new(is_new, key, None))
        || component.variants.iter().flatten().any(|variant| {
            variant
                .properties
                .iter()
                .any(|(key, value)| key_is_new(is_new, key, Some(value)))
        })
        || component.properties.iter().flatten().any(|property| {
            property
                .target
                .as_ref()
                .is_some_and(|target| key_is_new(is_new, target, Some(&property.default)))
        })
        || component.nodes.iter().any(|node| node_is_new(is_new, node))
}

/// Whether a layer, an override, a variant or an allowed key binds something `is_new`
/// says yes to.
fn uses_binding(document: &Document, is_new: IsNew) -> bool {
    let releases = document
        .library
        .iter()
        .flat_map(|library| library.releases.iter())
        .flat_map(|release| release.components.iter());
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .any(|node| node_is_new(is_new, node))
        || document
            .components
            .iter()
            .chain(releases)
            .any(|component| component_is_new(is_new, component))
}

pub(crate) fn document_uses_variable_bindings(document: &Document) -> bool {
    let kinds: Kinds = document
        .tokens
        .iter()
        .map(|token| (token.id.as_str(), token.kind))
        .collect();
    uses_binding(document, &|property, token| {
        added_by_2(&kinds, property, token)
    })
}

pub(crate) fn document_uses_token_bindings_3(document: &Document) -> bool {
    uses_binding(document, &|property, _| added_by_3(property))
        || layers(document).any(|node| {
            node.surface
                .as_ref()
                .is_some_and(|surface| !item_token_uses(surface).is_empty())
        })
}
