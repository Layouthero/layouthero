//! V5-F05: which documents need `tokens.types.1` and `tokens.bindings.2`.
//! Mirrors `variableFeatures.ts`.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::{Component, Document, Node, TokenBindingProperty, TokenKind};

pub const TOKEN_TYPES_FEATURE: &str = "tokens.types.1";
pub const TOKEN_BINDINGS_FEATURE: &str = "tokens.bindings.2";

type Kinds<'a> = BTreeMap<&'a str, TokenKind>;

pub(crate) fn document_uses_variable_types(document: &Document) -> bool {
    document.tokens.iter().any(|token| {
        matches!(
            token.kind,
            TokenKind::Number | TokenKind::Text | TokenKind::Boolean
        )
    })
}

/// Whether the property took no such token before the feature.
fn is_new(kinds: &Kinds, property: TokenBindingProperty, token: Option<&str>) -> bool {
    let former = match property {
        TokenBindingProperty::Fill | TokenBindingProperty::Typography => return false,
        TokenBindingProperty::Gap | TokenBindingProperty::Padding => TokenKind::Spacing,
        TokenBindingProperty::Radius => TokenKind::Radius,
        _ => return true,
    };
    token
        .and_then(|id| kinds.get(id))
        .is_some_and(|kind| *kind != former)
}

/// A key such as `label.token_bindings.width` and the override stored under it.
fn key_is_new(kinds: &Kinds, key: &str, value: Option<&Value>) -> bool {
    key.contains("token_bindings.")
        && key
            .rsplit('.')
            .next()
            .and_then(TokenBindingProperty::parse)
            .is_some_and(|property| {
                let token = value
                    .and_then(|value| value.get("token_id"))
                    .and_then(Value::as_str);
                is_new(kinds, property, token)
            })
}

fn node_is_new(kinds: &Kinds, node: &Node) -> bool {
    node.token_bindings.as_ref().is_some_and(|bindings| {
        bindings
            .ids()
            .any(|(property, id)| is_new(kinds, property, Some(id.as_str())))
    }) || node
        .overrides
        .iter()
        .any(|(key, value)| key_is_new(kinds, key, Some(value)))
}

fn component_is_new(kinds: &Kinds, component: &Component) -> bool {
    component
        .overrides_whitelist
        .iter()
        .any(|key| key_is_new(kinds, key, None))
        || component.variants.iter().flatten().any(|variant| {
            variant
                .properties
                .iter()
                .any(|(key, value)| key_is_new(kinds, key, Some(value)))
        })
        || component.properties.iter().flatten().any(|property| {
            property
                .target
                .as_ref()
                .is_some_and(|target| key_is_new(kinds, target, Some(&property.default)))
        })
        || component.nodes.iter().any(|node| node_is_new(kinds, node))
}

pub(crate) fn document_uses_variable_bindings(document: &Document) -> bool {
    let kinds: Kinds = document
        .tokens
        .iter()
        .map(|token| (token.id.as_str(), token.kind))
        .collect();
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
        .any(|node| node_is_new(&kinds, node))
        || document
            .components
            .iter()
            .chain(releases)
            .any(|component| component_is_new(&kinds, component))
}
