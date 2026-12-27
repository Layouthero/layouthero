//! V5-F05 (0.3.1): collections, descriptions and scopes of tokens (`tokens.library.1`).
//! Mirrors `tokenLibrary.ts`.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::modes::TokenMode;
use crate::{Document, Id, Token, TokenBindingProperty, TokenKind, ValidationError};

pub const TOKEN_LIBRARY_FEATURE: &str = "tokens.library.1";

pub const MAX_TOKEN_DESCRIPTION_CHARS: usize = 10_000;

/// A named set of tokens. The list in the document keeps its order and an empty one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenCollection {
    pub id: Id,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Its modes, in the order they are shown. A collection with modes is one axis (`tokens.modes.2`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modes: Option<Vec<TokenMode>>,
    /// The mode that holds the tokens' own values; absent: the first one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_mode: Option<String>,
}

/// The scopes a token of this kind may name; none for a kind that has one place only.
#[must_use]
pub const fn scopes_of_kind(kind: TokenKind) -> &'static [&'static str] {
    match kind {
        TokenKind::Color => &["fill", "stroke", "shadow", "gradient"],
        TokenKind::Number | TokenKind::Spacing | TokenKind::Radius => &[
            "size",
            "spacing",
            "radius",
            "text_style",
            "opacity",
            "rotation",
            "stroke_width",
        ],
        TokenKind::Text => &["content", "typeface"],
        TokenKind::Typography
        | TokenKind::Boolean
        | TokenKind::Shadow
        | TokenKind::FontFamily
        | TokenKind::FontWeight
        | TokenKind::TextCase => &[],
    }
}

/// The scope a binding of a layer asks for; `None`: every token of a fitting kind may go there.
#[must_use]
pub const fn scope_of_binding(property: TokenBindingProperty) -> Option<&'static str> {
    use TokenBindingProperty as P;
    match property {
        P::Fill => Some("fill"),
        P::Gap
        | P::RowGap
        | P::Padding
        | P::PaddingTop
        | P::PaddingRight
        | P::PaddingBottom
        | P::PaddingLeft => Some("spacing"),
        P::Radius => Some("radius"),
        P::Width | P::Height | P::MinWidth | P::MaxWidth | P::MinHeight | P::MaxHeight => {
            Some("size")
        }
        P::FontSize
        | P::LineHeight
        | P::LetterSpacing
        | P::ParagraphSpacing
        | P::ParagraphIndent
        | P::FontWeight => Some("text_style"),
        P::FontFamily => Some("typeface"),
        P::Characters => Some("content"),
        P::Opacity => Some("opacity"),
        P::Rotation => Some("rotation"),
        P::Typography | P::Visible | P::Shadow | P::TextCase => None,
    }
}

/// Whether the scopes of a token let it go where `scope` is asked for.
#[must_use]
pub fn scope_allows(token: &Token, scope: Option<&str>) -> bool {
    match (scope, &token.scopes) {
        (Some(scope), Some(scopes)) => scopes.iter().any(|name| name == scope),
        _ => true,
    }
}

fn scope_error(kind: TokenKind, scopes: &[String]) -> Option<String> {
    let fitting = scopes_of_kind(kind);
    if fitting.is_empty() {
        return Some(format!("a {} token takes no scopes", kind.as_str()));
    }
    if scopes.is_empty() {
        return Some("a list of scopes names at least one".to_string());
    }
    if let Some(unfit) = scopes.iter().find(|name| !fitting.contains(&name.as_str())) {
        return Some(format!("a {} token has no scope '{unfit}'", kind.as_str()));
    }
    let distinct: HashSet<&String> = scopes.iter().collect();
    (distinct.len() != scopes.len()).then(|| "a scope is named twice".to_string())
}

fn description_error(description: Option<&String>) -> Option<String> {
    description
        .is_some_and(|text| text.chars().count() > MAX_TOKEN_DESCRIPTION_CHARS)
        .then(|| format!("a description has at most {MAX_TOKEN_DESCRIPTION_CHARS} characters"))
}

/// What the collections, descriptions and scopes of a document must satisfy.
pub(crate) fn validate_token_library(document: &Document) -> Result<(), ValidationError> {
    validate_token_list(&document.tokens, &document.token_collections)
}

pub(crate) fn validate_token_list(
    tokens: &[Token],
    collections: &[TokenCollection],
) -> Result<(), ValidationError> {
    let mut known: HashSet<&Id> = HashSet::new();
    for collection in collections {
        if collection.name.trim().is_empty() {
            return Err(ValidationError::InvalidFormat(format!(
                "Token collection {} name must be non-empty",
                collection.id
            )));
        }
        if let Some(message) = description_error(collection.description.as_ref()) {
            return Err(ValidationError::InvalidFormat(format!(
                "Token collection '{}': {message}",
                collection.name
            )));
        }
        known.insert(&collection.id);
    }
    for token in tokens {
        if let Some(collection) = &token.collection
            && !known.contains(collection)
        {
            return Err(ValidationError::DanglingReference(collection.clone()));
        }
        let found = description_error(token.description.as_ref()).or_else(|| {
            token
                .scopes
                .as_ref()
                .and_then(|scopes| scope_error(token.kind, scopes))
        });
        if let Some(message) = found {
            return Err(ValidationError::InvalidFormat(format!(
                "Token '{}': {message}",
                token.name
            )));
        }
    }
    Ok(())
}

pub(crate) fn document_uses_token_library(document: &Document) -> bool {
    !document.token_collections.is_empty()
        || document.tokens.iter().any(|token| {
            token.collection.is_some() || token.description.is_some() || token.scopes.is_some()
        })
}
