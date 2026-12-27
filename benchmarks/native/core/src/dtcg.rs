//! W3C Design Tokens Community Group (DTCG) compatible export and import subset
//! with explicit diagnostics/warnings for unsupported constructs.

use crate::token_library::{TokenCollection, scopes_of_kind, validate_token_list};
use crate::tokens::{
    ArtworkTheme, TokenModes, TypedTokenValue, effective_artwork_theme, parse_color_value,
    parse_mode_alias, parse_non_negative_scalar, parse_typed_token_value, resolve_token,
};
use crate::{Id, Token, TokenKind, ValidationError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashSet};

/// Explicit diagnostic or warning produced during DTCG export/import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DtcgDiagnostic {
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub message: String,
}

/// Options controlling DTCG export.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DtcgExportOptions {
    pub theme: ArtworkTheme,
    pub include_extensions: bool,
}

impl Default for DtcgExportOptions {
    fn default() -> Self {
        Self {
            theme: ArtworkTheme::Light,
            include_extensions: true,
        }
    }
}

/// Result of exporting document tokens into the DTCG-compatible subset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DtcgExportResult {
    pub dtcg: Value,
    pub warnings: Vec<DtcgDiagnostic>,
}

/// Result of importing tokens from a DTCG JSON object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DtcgImportResult {
    pub tokens: Vec<Token>,
    /// The collections the file lists, empty ones included.
    #[serde(default)]
    pub collections: Vec<TokenCollection>,
    pub warnings: Vec<DtcgDiagnostic>,
    pub errors: Vec<DtcgDiagnostic>,
}

fn normalize_segments(name: &str) -> Vec<String> {
    let raw_parts: Vec<&str> = name
        .split(['.', '/'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if raw_parts.is_empty() {
        return vec!["token".to_string()];
    }
    raw_parts
        .into_iter()
        .map(|part| {
            let cleaned: String = part
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                        c
                    } else {
                        '-'
                    }
                })
                .collect();
            let trimmed = cleaned.trim_matches('-');
            if trimmed.is_empty() || trimmed.starts_with('$') {
                format!("t-{}", trimmed.trim_start_matches('$'))
            } else {
                trimmed.to_string()
            }
        })
        .collect()
}

fn format_px(v: f32) -> String {
    if v.fract() == 0.0 {
        #[allow(clippy::cast_possible_truncation)]
        let i = v as i64;
        format!("{i}px")
    } else {
        format!("{v}px")
    }
}

fn insert_at_path(root: &mut Map<String, Value>, path: &[String], leaf: Value) {
    if path.is_empty() {
        return;
    }
    if path.len() == 1 {
        root.insert(path[0].clone(), leaf);
        return;
    }
    let head = path[0].clone();
    let entry = root
        .entry(head)
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    if let Some(child_map) = entry.as_object_mut() {
        insert_at_path(child_map, &path[1..], leaf);
    }
}

/// Export a document's tokens to a DTCG-compatible JSON subset with explicit warnings
/// for multi-theme modes, per-mode aliases, node bindings, and extension metadata.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn export_tokens_to_dtcg(
    document: &crate::Document,
    options: Option<DtcgExportOptions>,
) -> DtcgExportResult {
    let opts = options.unwrap_or(DtcgExportOptions {
        theme: effective_artwork_theme(document),
        include_extensions: true,
    });
    let other_theme = match opts.theme {
        ArtworkTheme::Light => ArtworkTheme::Dark,
        ArtworkTheme::Dark => ArtworkTheme::Light,
    };

    let mut warnings: Vec<DtcgDiagnostic> = Vec::new();
    let mut path_by_id: BTreeMap<String, String> = BTreeMap::new();
    let mut used_paths: HashSet<String> = HashSet::new();

    for token in &document.tokens {
        let mut segments = normalize_segments(&token.name);
        let mut joined = segments.join(".");
        if !used_paths.insert(joined.clone()) {
            let fallback_seg = format!(
                "{}-{}",
                segments.last().map_or("token", String::as_str),
                token.id.as_str()
            );
            if let Some(last) = segments.last_mut() {
                *last = fallback_seg;
            }
            let new_joined = segments.join(".");
            warnings.push(DtcgDiagnostic {
                code: "NAME_COLLISION".to_string(),
                token_id: Some(token.id.as_str().to_string()),
                path: Some(new_joined.clone()),
                message: format!(
                    "token '{}' collided on DTCG path '{joined}'; disambiguated as '{new_joined}'",
                    token.name
                ),
            });
            used_paths.insert(new_joined.clone());
            joined = new_joined;
        }
        path_by_id.insert(token.id.as_str().to_string(), joined);
    }

    let mut root = Map::new();
    for token in &document.tokens {
        let path_str = path_by_id[token.id.as_str()].clone();
        let segments: Vec<String> = path_str.split('.').map(ToString::to_string).collect();

        let dtcg_type = match token.kind {
            TokenKind::Color => "color",
            TokenKind::Typography => "typography",
            TokenKind::Spacing | TokenKind::Radius => "dimension",
            TokenKind::Number => "number",
            TokenKind::Text => "string",
            TokenKind::Boolean => "boolean",
            TokenKind::Shadow => "shadow",
            TokenKind::FontFamily => "fontFamily",
            TokenKind::FontWeight => "fontWeight",
            TokenKind::TextCase => "textCase",
        };
        if matches!(
            token.kind,
            TokenKind::Text | TokenKind::Boolean | TokenKind::TextCase
        ) {
            warnings.push(DtcgDiagnostic {
                code: "NONSTANDARD_DTCG_TYPE".to_string(),
                token_id: Some(token.id.as_str().to_string()),
                path: Some(path_str.clone()),
                message: format!(
                    "token '{}' ({}) exported as '{dtcg_type}', a type DTCG does not define",
                    token.name,
                    token.kind.as_str()
                ),
            });
        }

        if matches!(token.kind, TokenKind::Spacing | TokenKind::Radius) && !opts.include_extensions
        {
            warnings.push(DtcgDiagnostic {
                code: "DIMENSION_KIND_LOSS".to_string(),
                token_id: Some(token.id.as_str().to_string()),
                path: Some(path_str.clone()),
                message: format!(
                    "token '{}' ({:?}) exported as DTCG 'dimension' without $extensions; spacing vs radius distinction is not preserved",
                    token.name, token.kind
                ),
            });
        }

        // Check active mode alias vs top-level alias vs concrete value.
        let mode_alias = token
            .modes
            .as_ref()
            .and_then(|m| m.get(opts.theme))
            .and_then(parse_mode_alias)
            .and_then(Result::ok);
        let other_mode_entry = token.modes.as_ref().and_then(|m| m.get(other_theme));

        if other_mode_entry.is_some() {
            warnings.push(DtcgDiagnostic {
                code: "THEME_MODES_SUBSET".to_string(),
                token_id: Some(token.id.as_str().to_string()),
                path: Some(path_str.clone()),
                message: format!(
                    "token '{}' defines multiple artwork theme modes; standard DTCG $value exported {:?} mode only",
                    token.name, opts.theme
                ),
            });
        }
        if mode_alias.is_some() {
            warnings.push(DtcgDiagnostic {
                code: "PER_MODE_ALIAS_FLATTENED".to_string(),
                token_id: Some(token.id.as_str().to_string()),
                path: Some(path_str.clone()),
                message: format!(
                    "token '{}' uses a per-mode alias in {:?}; flattened to DTCG alias reference",
                    token.name, opts.theme
                ),
            });
        }

        let effective_alias = mode_alias.or_else(|| {
            if token
                .modes
                .as_ref()
                .and_then(|m| m.get(opts.theme))
                .is_none()
            {
                token.alias.clone()
            } else {
                None
            }
        });

        let dtcg_value = if let Some(target_id) = effective_alias {
            if let Some(target_path) = path_by_id.get(target_id.as_str()) {
                Value::String(format!("{{{target_path}}}"))
            } else {
                warnings.push(DtcgDiagnostic {
                    code: "UNRESOLVED_ALIAS".to_string(),
                    token_id: Some(token.id.as_str().to_string()),
                    path: Some(path_str.clone()),
                    message: format!(
                        "token '{}' references unknown alias '{}'",
                        token.name, target_id
                    ),
                });
                Value::Null
            }
        } else {
            match resolve_token(&document.tokens, &token.id, opts.theme) {
                Ok(resolved) => {
                    if resolved.missing_theme_value {
                        warnings.push(DtcgDiagnostic {
                            code: "MISSING_THEME_VALUE".to_string(),
                            token_id: Some(token.id.as_str().to_string()),
                            path: Some(path_str.clone()),
                            message: format!(
                                "token '{}' lacks explicit {:?} mode value; exported fallback value",
                                token.name, opts.theme
                            ),
                        });
                    }
                    typed_value_to_dtcg(&resolved.value)
                }
                Err(err) => {
                    warnings.push(DtcgDiagnostic {
                        code: "TOKEN_RESOLUTION_FAILED".to_string(),
                        token_id: Some(token.id.as_str().to_string()),
                        path: Some(path_str.clone()),
                        message: err.to_string(),
                    });
                    Value::Null
                }
            }
        };

        let mut leaf = Map::new();
        leaf.insert("$type".to_string(), Value::String(dtcg_type.to_string()));
        leaf.insert("$value".to_string(), dtcg_value);
        if let Some(description) = &token.description {
            leaf.insert(
                "$description".to_string(),
                Value::String(description.clone()),
            );
        }
        if opts.include_extensions {
            let mut lh_ext = Map::new();
            lh_ext.insert(
                "id".to_string(),
                Value::String(token.id.as_str().to_string()),
            );
            lh_ext.insert(
                "kind".to_string(),
                serde_json::to_value(token.kind).unwrap_or(Value::Null),
            );
            if let Some(modes) = &token.modes
                && !modes.is_empty()
                && let Ok(modes_val) = serde_json::to_value(modes)
            {
                lh_ext.insert("modes".to_string(), modes_val);
            }
            if let Some(collection) = &token.collection {
                lh_ext.insert(
                    "collection".to_string(),
                    Value::String(collection.as_str().to_string()),
                );
            }
            if let Some(scopes) = &token.scopes {
                lh_ext.insert("scopes".to_string(), serde_json::json!(scopes));
            }
            let mut extensions = Map::new();
            extensions.insert("com.layouthero".to_string(), Value::Object(lh_ext));
            leaf.insert("$extensions".to_string(), Value::Object(extensions));
        }
        insert_at_path(&mut root, &segments, Value::Object(leaf));
    }

    if opts.include_extensions && !document.token_collections.is_empty() {
        root.insert(
            "$extensions".to_string(),
            serde_json::json!({"com.layouthero": {"collections": document.token_collections}}),
        );
    }
    if !opts.include_extensions
        && (!document.token_collections.is_empty()
            || document.tokens.iter().any(|token| token.scopes.is_some()))
    {
        warnings.push(DtcgDiagnostic {
            code: "COLLECTIONS_AND_SCOPES_OMITTED".to_string(),
            token_id: None,
            path: None,
            message:
                "collections and scopes of tokens need $extensions; they are not in this export"
                    .to_string(),
        });
    }

    let bound_node_count: usize = document
        .manifest
        .pages
        .iter()
        .flat_map(|p| p.nodes.iter())
        .chain(document.components.iter().flat_map(|c| c.nodes.iter()))
        .filter(|n| n.token_bindings.as_ref().is_some_and(|b| !b.is_empty()))
        .count();
    if bound_node_count > 0 {
        warnings.push(DtcgDiagnostic {
            code: "NODE_BINDINGS_OMITTED".to_string(),
            token_id: None,
            path: None,
            message: format!(
                "{bound_node_count} node(s) have token bindings; DTCG token JSON carries token definitions only"
            ),
        });
    }

    DtcgExportResult {
        dtcg: Value::Object(root),
        warnings,
    }
}

fn typed_value_to_dtcg(value: &TypedTokenValue) -> Value {
    match value {
        TypedTokenValue::Color(c) => Value::String(c.to_hex()),
        TypedTokenValue::Spacing(v) | TypedTokenValue::Radius(v) => Value::String(format_px(*v)),
        TypedTokenValue::Number(_)
        | TypedTokenValue::Text(_)
        | TypedTokenValue::Boolean(_)
        | TypedTokenValue::FontFamily(_)
        | TypedTokenValue::FontWeight(_)
        | TypedTokenValue::TextCase(_) => value.to_json_value(),
        TypedTokenValue::Shadow(shadows) => shadows
            .iter()
            .map(|shadow| {
                let mut item = Map::new();
                item.insert("color".to_string(), shadow.color.to_hex().into());
                for (key, size) in [
                    ("offsetX", shadow.offset_x),
                    ("offsetY", shadow.offset_y),
                    ("blur", shadow.blur),
                    ("spread", shadow.spread),
                ] {
                    item.insert(key.to_string(), format_px(size).into());
                }
                if shadow.inner {
                    item.insert("inset".to_string(), true.into());
                }
                Value::Object(item)
            })
            .collect(),
        TypedTokenValue::Typography(t) => {
            let mut obj = Map::new();
            obj.insert(
                "fontFamily".to_string(),
                Value::String(t.font_family.clone()),
            );
            obj.insert(
                "fontSize".to_string(),
                Value::String(format_px(t.font_size)),
            );
            obj.insert(
                "fontWeight".to_string(),
                Value::Number(t.font_weight.into()),
            );
            obj.insert(
                "lineHeight".to_string(),
                Value::String(format_px(t.line_height)),
            );
            if let Some(ls) = t.letter_spacing {
                obj.insert("letterSpacing".to_string(), Value::String(format_px(ls)));
            }
            Value::Object(obj)
        }
    }
}

/// Import a DTCG JSON object into typed LayoutHero `Token`s with explicit diagnostics.
#[must_use]
pub fn import_tokens_from_dtcg(raw: &Value) -> DtcgImportResult {
    let mut warnings = Vec::new();
    let mut errors = Vec::new();
    let mut entries: Vec<CollectedDtcgEntry> = Vec::new();

    let Some(root) = raw.as_object() else {
        errors.push(DtcgDiagnostic {
            code: "INVALID_FORMAT".to_string(),
            token_id: None,
            path: None,
            message: "DTCG root must be a JSON object".to_string(),
        });
        return DtcgImportResult {
            tokens: Vec::new(),
            collections: Vec::new(),
            warnings,
            errors,
        };
    };

    let collections = read_collections(root, &mut warnings);
    collect_dtcg_entries(root, &[], None, &mut entries, &mut warnings);

    let mut path_to_id: BTreeMap<String, Id> = BTreeMap::new();
    for entry in &entries {
        path_to_id.insert(entry.path.clone(), entry.id.clone());
    }

    let mut tokens = Vec::new();
    for entry in entries {
        let mut alias: Option<Id> = None;
        let mut value = Value::Null;
        if let Some(alias_path) = &entry.alias_path {
            if let Some(target_id) = path_to_id.get(alias_path) {
                alias = Some(target_id.clone());
            } else {
                errors.push(DtcgDiagnostic {
                    code: "UNKNOWN_ALIAS".to_string(),
                    token_id: Some(entry.id.as_str().to_string()),
                    path: Some(entry.path.clone()),
                    message: format!(
                        "token '{}' references unknown DTCG alias '{{{alias_path}}}'",
                        entry.path
                    ),
                });
                continue;
            }
        } else {
            value = entry.value.clone();
        }

        let token = Token {
            mode_values: std::collections::BTreeMap::new(),
            id: entry.id.clone(),
            name: entry.path.clone(),
            kind: entry.kind,
            value,
            alias,
            modes: entry.modes.clone(),
            tier: None,
            extensions: None,
            collection: entry.collection.filter(|id| {
                let listed = collections.iter().any(|c| &c.id == id);
                if !listed {
                    warnings.push(DtcgDiagnostic {
                        code: "UNKNOWN_COLLECTION".to_string(),
                        token_id: Some(entry.id.as_str().to_string()),
                        path: Some(entry.path.clone()),
                        message: format!(
                            "the file does not list the collection '{id}' of '{}'",
                            entry.path
                        ),
                    });
                }
                listed
            }),
            description: entry.description,
            scopes: entry.scopes,
        };
        tokens.push(token);
    }

    if let Err(err) = crate::tokens::validate_tokens(&tokens, &[], &[])
        .and_then(|()| validate_token_list(&tokens, &collections))
    {
        let code = match &err {
            ValidationError::AliasCycle(_) => "ALIAS_CYCLE",
            ValidationError::AliasTypeMismatch(_) => "ALIAS_TYPE_MISMATCH",
            ValidationError::UnknownAlias(_) => "UNKNOWN_ALIAS",
            _ => "VALIDATION_ERROR",
        };
        errors.push(DtcgDiagnostic {
            code: code.to_string(),
            token_id: None,
            path: None,
            message: err.to_string(),
        });
    }

    DtcgImportResult {
        tokens,
        collections,
        warnings,
        errors,
    }
}

struct CollectedDtcgEntry {
    id: Id,
    path: String,
    kind: TokenKind,
    value: Value,
    alias_path: Option<String>,
    modes: Option<TokenModes>,
    collection: Option<Id>,
    description: Option<String>,
    scopes: Option<Vec<String>>,
}

/// The collections a file of ours lists on its root; what another file says there is not ours.
fn read_collections(
    root: &Map<String, Value>,
    warnings: &mut Vec<DtcgDiagnostic>,
) -> Vec<TokenCollection> {
    let listed = root
        .get("$extensions")
        .and_then(|e| e.get("com.layouthero"))
        .and_then(|e| e.get("collections"))
        .and_then(Value::as_array);
    let mut collections: Vec<TokenCollection> = Vec::new();
    for entry in listed.into_iter().flatten() {
        match serde_json::from_value::<TokenCollection>(entry.clone()) {
            Ok(collection)
                if !collection.name.trim().is_empty()
                    && collections.iter().all(|c| c.id != collection.id) =>
            {
                collections.push(collection);
            }
            _ => warnings.push(DtcgDiagnostic {
                code: "UNSUPPORTED_COLLECTION".to_string(),
                token_id: None,
                path: None,
                message: "a collection without a usable id and name was skipped".to_string(),
            }),
        }
    }
    collections
}

fn collect_dtcg_entries(
    obj: &Map<String, Value>,
    prefix: &[String],
    inherited_type: Option<&str>,
    out: &mut Vec<CollectedDtcgEntry>,
    warnings: &mut Vec<DtcgDiagnostic>,
) {
    let group_type = obj.get("$type").and_then(Value::as_str).or(inherited_type);

    if let Some(raw_val) = obj.get("$value") {
        let path = prefix.join(".");
        let ext = obj
            .get("$extensions")
            .and_then(Value::as_object)
            .and_then(|e| e.get("com.layouthero"))
            .and_then(Value::as_object);

        let id = ext
            .and_then(|e| e.get("id"))
            .and_then(Value::as_str)
            .and_then(|s| Id::parse(s).ok())
            .unwrap_or_else(|| {
                Id::parse(&format!("tok-{}", path.replace('.', "-"))).unwrap_or_else(|_| Id::new())
            });

        let ext_kind = ext
            .and_then(|e| e.get("kind"))
            .and_then(|k| serde_json::from_value::<TokenKind>(k.clone()).ok());

        let dtcg_type = obj.get("$type").and_then(Value::as_str).or(inherited_type);

        let kind = match (ext_kind, dtcg_type) {
            (Some(k), _) => k,
            (None, Some("color")) => TokenKind::Color,
            (None, Some("typography")) => TokenKind::Typography,
            (None, Some("number")) => TokenKind::Number,
            (None, Some("string")) => TokenKind::Text,
            (None, Some("boolean")) => TokenKind::Boolean,
            (None, Some("shadow")) => TokenKind::Shadow,
            (None, Some("fontFamily")) => TokenKind::FontFamily,
            (None, Some("fontWeight")) => TokenKind::FontWeight,
            (None, Some("textCase")) => TokenKind::TextCase,
            (None, Some("dimension")) => {
                if path.to_lowercase().contains("radius") {
                    TokenKind::Radius
                } else {
                    TokenKind::Spacing
                }
            }
            (None, Some(other)) => {
                warnings.push(DtcgDiagnostic {
                    code: "UNSUPPORTED_DTCG_TYPE".to_string(),
                    token_id: Some(id.as_str().to_string()),
                    path: Some(path),
                    message: format!("unsupported DTCG $type '{other}'; token skipped"),
                });
                return;
            }
            (None, None) => {
                warnings.push(DtcgDiagnostic {
                    code: "MISSING_DTCG_TYPE".to_string(),
                    token_id: Some(id.as_str().to_string()),
                    path: Some(path),
                    message: "missing DTCG $type; token skipped".to_string(),
                });
                return;
            }
        };

        let modes = ext
            .and_then(|e| e.get("modes"))
            .and_then(|m| serde_json::from_value::<TokenModes>(m.clone()).ok())
            .filter(|m| !m.is_empty());

        let collection = ext
            .and_then(|e| e.get("collection"))
            .and_then(Value::as_str)
            .and_then(|s| Id::parse(s).ok());
        let named = ext
            .and_then(|e| e.get("scopes"))
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        let mut scopes: Vec<String> = Vec::new();
        for scope in named.iter().filter_map(Value::as_str) {
            if scopes_of_kind(kind).contains(&scope) && scopes.iter().all(|s| s != scope) {
                scopes.push(scope.to_string());
            }
        }
        if scopes.len() != named.len() {
            warnings.push(DtcgDiagnostic {
                code: "UNSUPPORTED_SCOPE".to_string(),
                token_id: Some(id.as_str().to_string()),
                path: Some(path.clone()),
                message: format!(
                    "a scope of '{path}' does not fit a {} token and was left out",
                    kind.as_str()
                ),
            });
        }
        let scopes = (!scopes.is_empty()).then_some(scopes);
        let description = obj
            .get("$description")
            .and_then(Value::as_str)
            .map(str::to_string);

        // A string token that reads like a reference is one, as the format says.
        if let Some(s) = raw_val.as_str()
            && let Some(inner) = s.trim().strip_prefix('{').and_then(|x| x.strip_suffix('}'))
        {
            out.push(CollectedDtcgEntry {
                id,
                path,
                kind,
                value: Value::Null,
                alias_path: Some(inner.trim().to_string()),
                modes,
                collection,
                description,
                scopes,
            });
            return;
        }

        match parse_dtcg_concrete_value(kind, raw_val) {
            Ok(parsed) => {
                out.push(CollectedDtcgEntry {
                    id,
                    path,
                    kind,
                    value: parsed,
                    alias_path: None,
                    modes,
                    collection,
                    description,
                    scopes,
                });
            }
            Err(msg) => {
                warnings.push(DtcgDiagnostic {
                    code: "UNSUPPORTED_DTCG_VALUE".to_string(),
                    token_id: Some(id.as_str().to_string()),
                    path: Some(path),
                    message: msg,
                });
            }
        }
        return;
    }

    for (key, val) in obj {
        if key.starts_with('$') {
            continue;
        }
        if let Some(child) = val.as_object() {
            let mut next_prefix = prefix.to_vec();
            next_prefix.push(key.clone());
            collect_dtcg_entries(child, &next_prefix, group_type, out, warnings);
        }
    }
}

fn parse_dtcg_dimension(raw: &Value, label: &str) -> Result<f32, String> {
    if let Some(num) = raw.as_f64() {
        return parse_non_negative_scalar(&serde_json::json!(num), label);
    }
    let Some(text) = raw.as_str() else {
        return Err(format!("{label} must be a px/rem string or number"));
    };
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with("ms") || (lower.ends_with('s') && !lower.ends_with("ms")) {
        let unit = if lower.ends_with("ms") { "ms" } else { "s" };
        return Err(format!(
            "time unit '{unit}' is not a length; '{trimmed}' cannot be used where a length (px or rem) is required"
        ));
    }
    let (numeric_part, multiplier) = if let Some(px) = trimmed.strip_suffix("px") {
        (px.trim(), 1.0_f64)
    } else if let Some(rem) = trimmed.strip_suffix("rem") {
        (rem.trim(), 16.0_f64)
    } else {
        return Err(format!(
            "unsupported dimension unit in '{trimmed}' (supported: px, rem)"
        ));
    };
    let num: f64 = numeric_part
        .parse()
        .map_err(|_| format!("invalid dimension '{trimmed}'"))?;
    parse_non_negative_scalar(&serde_json::json!(num * multiplier), label)
}

/// One shadow or a list of them; lengths in px or rem, `inset` for one inside.
fn parse_dtcg_shadow(raw: &Value) -> Result<Value, String> {
    let items = raw
        .as_array()
        .map_or_else(|| std::slice::from_ref(raw), Vec::as_slice);
    let shadows = items
        .iter()
        .map(|item| {
            let Some(item) = item.as_object() else {
                return Err("shadow $value must be an object or a list of objects".to_string());
            };
            let length = |key: &str| -> Result<f64, String> {
                let given = item.get(key).unwrap_or(&Value::Null);
                if key == "spread" && given.is_null() {
                    return Ok(0.0);
                }
                // An offset may point left or up.
                if key.starts_with("offset") {
                    if let Some(number) = given.as_f64() {
                        return Ok(number);
                    }
                    if let Some(rest) = given.as_str().and_then(|s| s.trim().strip_prefix('-')) {
                        let size =
                            parse_dtcg_dimension(&rest.trim().into(), &format!("shadow.{key}"))?;
                        return Ok(-f64::from(size));
                    }
                }
                parse_dtcg_dimension(given, &format!("shadow.{key}")).map(f64::from)
            };
            Ok(serde_json::json!({
                "kind": if item.get("inset") == Some(&Value::Bool(true)) { "inner" } else { "outer" },
                "offset_x": length("offsetX")?,
                "offset_y": length("offsetY")?,
                "blur": length("blur")?,
                "spread": length("spread")?,
                "color": item.get("color"),
            }))
        })
        .collect::<Result<Vec<_>, String>>()?;
    parse_typed_token_value(TokenKind::Shadow, &Value::Array(shadows)).map(|t| t.to_json_value())
}

fn parse_dtcg_concrete_value(kind: TokenKind, raw: &Value) -> Result<Value, String> {
    match kind {
        TokenKind::Number
        | TokenKind::Text
        | TokenKind::Boolean
        | TokenKind::FontWeight
        | TokenKind::TextCase => parse_typed_token_value(kind, raw).map(|t| t.to_json_value()),
        TokenKind::Shadow => parse_dtcg_shadow(raw),
        TokenKind::FontFamily => {
            // A list of families: the first one is the one drawn.
            let family = raw.as_array().and_then(|list| list.first()).unwrap_or(raw);
            parse_typed_token_value(kind, family).map(|t| t.to_json_value())
        }
        TokenKind::Color => parse_color_value(raw).map(crate::tokens::ColorValue::to_json_value),
        TokenKind::Spacing => {
            let v = parse_dtcg_dimension(raw, "spacing")?;
            Ok(TypedTokenValue::Spacing(v).to_json_value())
        }
        TokenKind::Radius => {
            let v = parse_dtcg_dimension(raw, "radius")?;
            Ok(TypedTokenValue::Radius(v).to_json_value())
        }
        TokenKind::Typography => {
            let Some(obj) = raw.as_object() else {
                return Err("typography $value must be an object".to_string());
            };
            let font_family = obj
                .get("fontFamily")
                .or_else(|| obj.get("font_family"))
                .and_then(|v| match v {
                    Value::String(s) => Some(s.clone()),
                    Value::Array(arr) => {
                        arr.first().and_then(Value::as_str).map(ToString::to_string)
                    }
                    _ => None,
                })
                .ok_or_else(|| "typography.fontFamily must be a string".to_string())?;
            let font_size_val = obj
                .get("fontSize")
                .or_else(|| obj.get("font_size"))
                .ok_or_else(|| "missing typography.fontSize".to_string())?;
            let font_size = parse_dtcg_dimension(font_size_val, "typography.fontSize")?;
            let font_weight = obj
                .get("fontWeight")
                .or_else(|| obj.get("font_weight"))
                .and_then(Value::as_u64)
                .ok_or_else(|| "typography.fontWeight must be an integer".to_string())?;
            let line_height_val = obj
                .get("lineHeight")
                .or_else(|| obj.get("line_height"))
                .ok_or_else(|| "missing typography.lineHeight".to_string())?;
            let line_height = if let Some(mult) = line_height_val.as_f64() {
                if mult > 0.0 && mult <= 10.0 {
                    // DTCG unitless multiplier fallback vs px; treat <= 4 as multiplier? No, keep numeric px if > 4 or explicit.
                    #[allow(clippy::cast_possible_truncation)]
                    {
                        mult as f32
                    }
                } else {
                    #[allow(clippy::cast_possible_truncation)]
                    {
                        mult as f32
                    }
                }
            } else {
                parse_dtcg_dimension(line_height_val, "typography.lineHeight")?
            };
            let mut normalized = Map::new();
            normalized.insert("font_family".to_string(), Value::String(font_family));
            normalized.insert("font_size".to_string(), serde_json::json!(font_size));
            normalized.insert("line_height".to_string(), serde_json::json!(line_height));
            normalized.insert("font_weight".to_string(), Value::Number(font_weight.into()));
            if let Some(ls_raw) = obj
                .get("letterSpacing")
                .or_else(|| obj.get("letter_spacing"))
            {
                let ls = if let Some(n) = ls_raw.as_f64() {
                    #[allow(clippy::cast_possible_truncation)]
                    {
                        n as f32
                    }
                } else {
                    let s = ls_raw
                        .as_str()
                        .and_then(|t| t.trim().strip_suffix("px"))
                        .ok_or_else(|| "unsupported letterSpacing unit".to_string())?;
                    s.trim()
                        .parse::<f32>()
                        .map_err(|_| "invalid letterSpacing".to_string())?
                };
                normalized.insert("letter_spacing".to_string(), serde_json::json!(ls));
            }
            let val = Value::Object(normalized);
            parse_typed_token_value(TokenKind::Typography, &val).map(|t| t.to_json_value())
        }
    }
}
