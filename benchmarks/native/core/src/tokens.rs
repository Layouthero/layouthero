//! Typed design tokens, alias cycle rejection, light/dark artwork themes,
//! and node token binding resolution.

use crate::modes::{ModeMap, modes_at, token_in_mode};
use crate::surface::CornerRadii;
use crate::surface::Rgba;
use crate::surface_tokens::{
    ItemTokenProperty, SurfaceItemRef, color_with_factor, item_token_uses,
};
use crate::variables;
use crate::{
    Component, Document, Id, Layout, MAX_COORDINATE, Node, Page, Paint, Token, TokenKind,
    ValidationError,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// Artwork theme mode — explicitly separate from the application UI chrome theme.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, Ord, PartialOrd, Default, Serialize, Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum ArtworkTheme {
    #[default]
    Light,
    Dark,
}

/// Optional per-theme overrides on a [`Token`].
///
/// Each entry holds either a typed value matching the token's [`TokenKind`]
/// or an alias object `{"alias": "<token_id>"}`.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct TokenModes {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub light: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dark: Option<Value>,
}

impl TokenModes {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.light.is_none() && self.dark.is_none()
    }

    #[must_use]
    pub fn get(&self, theme: ArtworkTheme) -> Option<&Value> {
        match theme {
            ArtworkTheme::Light => self.light.as_ref(),
            ArtworkTheme::Dark => self.dark.as_ref(),
        }
    }

    pub fn set(&mut self, theme: ArtworkTheme, value: Option<Value>) {
        match theme {
            ArtworkTheme::Light => self.light = value,
            ArtworkTheme::Dark => self.dark = value,
        }
    }
}

/// The properties and their fields in one list, in the order the bindings are written. The first five
/// are the ones of V4; the others are `tokens.bindings.2`. Mirrors `TOKEN_BINDING_PROPERTIES`.
macro_rules! token_bindings {
    ($($property:ident => $field:ident),+ $(,)?) => {
        /// Bindings from semantic node properties to token IDs.
        #[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
        pub struct TokenBindings {
            $(
                #[serde(default, skip_serializing_if = "Option::is_none")]
                pub $field: Option<Id>,
            )+
        }

        /// Node property slot that can be bound to a token.
        #[derive(
            Debug, Clone, Copy, PartialEq, Eq, Hash, Ord, PartialOrd, Serialize, Deserialize,
        )]
        #[serde(rename_all = "snake_case")]
        pub enum TokenBindingProperty {
            $($property,)+
        }

        impl TokenBindings {
            #[must_use]
            pub fn get(&self, property: TokenBindingProperty) -> Option<&Id> {
                match property {
                    $(TokenBindingProperty::$property => self.$field.as_ref(),)+
                }
            }

            pub fn set(&mut self, property: TokenBindingProperty, token_id: Option<Id>) {
                match property {
                    $(TokenBindingProperty::$property => self.$field = token_id,)+
                }
            }
        }

        impl TokenBindingProperty {
            pub const ALL: &[Self] = &[$(Self::$property),+];

            #[must_use]
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$property => stringify!($field),)+
                }
            }
        }
    };
}

token_bindings!(
    Fill => fill,
    Typography => typography,
    Gap => gap,
    Padding => padding,
    Radius => radius,
    RowGap => row_gap,
    PaddingTop => padding_top,
    PaddingRight => padding_right,
    PaddingBottom => padding_bottom,
    PaddingLeft => padding_left,
    Width => width,
    Height => height,
    MinWidth => min_width,
    MaxWidth => max_width,
    MinHeight => min_height,
    MaxHeight => max_height,
    FontSize => font_size,
    LineHeight => line_height,
    LetterSpacing => letter_spacing,
    ParagraphSpacing => paragraph_spacing,
    ParagraphIndent => paragraph_indent,
    FontWeight => font_weight,
    FontFamily => font_family,
    Characters => characters,
    Visible => visible,
    Opacity => opacity,
    Rotation => rotation,
    Shadow => shadow,
    TextCase => text_case,
);

/// The token kinds whose value is a number.
const NUMERIC_KINDS: &[TokenKind] = &[TokenKind::Number, TokenKind::Spacing, TokenKind::Radius];

impl TokenBindings {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.ids().next().is_none()
    }

    /// The tokens bound, each with the property it sets.
    pub fn ids(&self) -> impl Iterator<Item = (TokenBindingProperty, &Id)> {
        TokenBindingProperty::ALL
            .iter()
            .filter_map(|&property| self.get(property).map(|id| (property, id)))
    }
}

impl TokenBindingProperty {
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|p| p.as_str() == name)
    }

    /// The token kinds the value takes.
    #[must_use]
    pub const fn kinds(self) -> &'static [TokenKind] {
        match self {
            Self::Fill => &[TokenKind::Color],
            Self::Typography => &[TokenKind::Typography],
            Self::FontWeight => &[TokenKind::Number, TokenKind::FontWeight],
            Self::FontFamily => &[TokenKind::Text, TokenKind::FontFamily],
            Self::Characters => &[TokenKind::Text],
            Self::Shadow => &[TokenKind::Shadow],
            Self::TextCase => &[TokenKind::TextCase],
            Self::Visible => &[TokenKind::Boolean],
            _ => NUMERIC_KINDS,
        }
    }

    #[must_use]
    pub fn accepts(self, kind: TokenKind) -> bool {
        self.kinds().contains(&kind)
    }

    /// "a number, spacing or radius token": what a refusal says a value takes.
    #[must_use]
    pub fn kinds_text(self) -> String {
        let names: Vec<&str> = self.kinds().iter().map(|kind| kind.as_str()).collect();
        match names.split_last() {
            Some((last, rest)) if !rest.is_empty() => {
                format!("{} or {last} token", rest.join(", "))
            }
            _ => format!("{} token", names.join("")),
        }
    }

    /// Whether only a text layer takes the binding.
    #[must_use]
    pub const fn is_text(self) -> bool {
        matches!(
            self,
            Self::FontSize
                | Self::LineHeight
                | Self::LetterSpacing
                | Self::ParagraphSpacing
                | Self::ParagraphIndent
                | Self::FontWeight
                | Self::FontFamily
                | Self::Characters
                | Self::TextCase
        )
    }
}

/// The longest text a text token holds.
pub const MAX_TOKEN_TEXT_CHARS: usize = 10_000;

/// Typed sRGBA color token value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColorValue {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl ColorValue {
    #[must_use]
    pub fn to_hex(self) -> String {
        if self.a == 255 {
            format!("#{:02x}{:02x}{:02x}", self.r, self.g, self.b)
        } else {
            format!("#{:02x}{:02x}{:02x}{:02x}", self.r, self.g, self.b, self.a)
        }
    }

    #[must_use]
    pub fn to_json_value(self) -> Value {
        serde_json::json!({
            "r": self.r,
            "g": self.g,
            "b": self.b,
            "a": self.a,
        })
    }
}

/// Typed typography token value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TypographyValue {
    pub font_family: String,
    pub font_size: f32,
    pub line_height: f32,
    pub font_weight: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f32>,
}

impl TypographyValue {
    #[must_use]
    pub fn to_json_value(&self) -> Value {
        let mut map = Map::new();
        map.insert(
            "font_family".to_string(),
            Value::String(self.font_family.clone()),
        );
        map.insert(
            "font_size".to_string(),
            clean_json_number(f64::from(self.font_size)),
        );
        map.insert(
            "line_height".to_string(),
            clean_json_number(f64::from(self.line_height)),
        );
        map.insert(
            "font_weight".to_string(),
            Value::Number(self.font_weight.into()),
        );
        if let Some(ls) = self.letter_spacing {
            map.insert(
                "letter_spacing".to_string(),
                clean_json_number(f64::from(ls)),
            );
        }
        Value::Object(map)
    }
}

/// Strongly typed resolved value of a [`Token`].
#[derive(Debug, Clone, PartialEq)]
pub enum TypedTokenValue {
    Color(ColorValue),
    Typography(TypographyValue),
    Spacing(f32),
    Radius(f32),
    /// Kept as `f64`, so that a token exchange gives back the number that was written.
    Number(f64),
    Text(String),
    Boolean(bool),
    Shadow(Vec<TokenShadow>),
    FontFamily(String),
    FontWeight(u16),
    TextCase(&'static str),
}

/// One shadow of a shadow token: a shadow of a layer without its id and switch.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TokenShadow {
    pub inner: bool,
    pub offset_x: f32,
    pub offset_y: f32,
    pub blur: f32,
    pub spread: f32,
    pub color: ColorValue,
}

impl TokenShadow {
    #[must_use]
    pub const fn kind_name(self) -> &'static str {
        if self.inner { "inner" } else { "outer" }
    }

    fn to_json_value(self) -> Value {
        serde_json::json!({
            "kind": self.kind_name(),
            "offset_x": clean_json_number(f64::from(self.offset_x)),
            "offset_y": clean_json_number(f64::from(self.offset_y)),
            "blur": clean_json_number(f64::from(self.blur)),
            "spread": clean_json_number(f64::from(self.spread)),
            "color": self.color.to_json_value(),
        })
    }
}

/// The values of a text case token; `none` shows the letters as typed.
pub const TOKEN_TEXT_CASES: [&str; 4] = ["upper", "lower", "title", "none"];

impl TypedTokenValue {
    #[must_use]
    pub fn kind(&self) -> TokenKind {
        match self {
            Self::Color(_) => TokenKind::Color,
            Self::Typography(_) => TokenKind::Typography,
            Self::Spacing(_) => TokenKind::Spacing,
            Self::Radius(_) => TokenKind::Radius,
            Self::Number(_) => TokenKind::Number,
            Self::Text(_) => TokenKind::Text,
            Self::Boolean(_) => TokenKind::Boolean,
            Self::Shadow(_) => TokenKind::Shadow,
            Self::FontFamily(_) => TokenKind::FontFamily,
            Self::FontWeight(_) => TokenKind::FontWeight,
            Self::TextCase(_) => TokenKind::TextCase,
        }
    }

    /// The number a length takes; `None` for a value that is not one.
    #[must_use]
    pub fn number(&self) -> Option<f32> {
        match *self {
            Self::Spacing(v) | Self::Radius(v) => Some(v),
            #[allow(clippy::cast_possible_truncation)]
            Self::Number(v) => Some(v as f32),
            Self::FontWeight(v) => Some(f32::from(v)),
            _ => None,
        }
    }

    #[must_use]
    pub fn to_json_value(&self) -> Value {
        match self {
            Self::Color(c) => c.to_json_value(),
            Self::Typography(t) => t.to_json_value(),
            Self::Spacing(v) | Self::Radius(v) => clean_json_number(f64::from(*v)),
            Self::Number(v) => clean_json_number(*v),
            Self::Text(v) | Self::FontFamily(v) => Value::String(v.clone()),
            Self::Boolean(v) => Value::Bool(*v),
            Self::Shadow(shadows) => shadows.iter().map(|s| s.to_json_value()).collect(),
            Self::FontWeight(v) => Value::Number((*v).into()),
            Self::TextCase(v) => Value::String((*v).to_string()),
        }
    }
}

/// Result of resolving a token for a specific [`ArtworkTheme`].
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedToken {
    pub id: Id,
    pub kind: TokenKind,
    pub theme: ArtworkTheme,
    pub value: TypedTokenValue,
    pub alias_trail: Vec<Id>,
    pub missing_theme_value: bool,
    pub used_fallback: bool,
}

/// Reference from a node or component node to a token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenNodeBindingRef {
    pub page_id: Option<Id>,
    pub component_id: Option<Id>,
    pub node_id: Id,
    pub property: TokenBindingProperty,
    /// The layer uses the token through an override, stored under this key.
    pub override_key: Option<String>,
    /// The item of the surface that holds the reference; `property` is then `Fill` (its color) or
    /// `Width`.
    pub item: Option<SurfaceItemRef>,
}

/// Reverse-dependency usage summary for a token.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TokenUsage {
    pub aliased_by: Vec<Id>,
    pub node_bindings: Vec<TokenNodeBindingRef>,
}

/// Active artwork theme for a document (`Light` when omitted).
#[must_use]
pub fn effective_artwork_theme(document: &Document) -> ArtworkTheme {
    document.manifest.artwork_theme.unwrap_or_default()
}

fn clean_json_number(v: f64) -> Value {
    if v.is_finite()
        && v.fract() == 0.0
        && (-9_007_199_254_740_991.0..=9_007_199_254_740_991.0).contains(&v)
    {
        #[allow(clippy::cast_possible_truncation)]
        let int_val = v as i64;
        return Value::Number(int_val.into());
    }
    serde_json::Number::from_f64(v).map_or(Value::Null, Value::Number)
}

/// Parse a hex string (`#RRGGBB` or `#RRGGBBAA`) into [`ColorValue`].
///
/// # Errors
/// Returns an error string when the string is not a valid 6- or 8-digit hex color.
pub fn parse_hex_color(raw: &str) -> Result<ColorValue, String> {
    let trimmed = raw.trim();
    let hex = trimmed
        .strip_prefix('#')
        .ok_or_else(|| format!("color string '{trimmed}' must start with '#'"))?;
    if hex.len() != 6 && hex.len() != 8 {
        return Err(format!("hex color '{trimmed}' must have 6 or 8 hex digits"));
    }
    let parse_byte = |slice: &str| -> Result<u8, String> {
        u8::from_str_radix(slice, 16)
            .map_err(|_| format!("invalid hex byte '{slice}' in color '{trimmed}'"))
    };
    let r = parse_byte(&hex[0..2])?;
    let g = parse_byte(&hex[2..4])?;
    let b = parse_byte(&hex[4..6])?;
    let a = if hex.len() == 8 {
        parse_byte(&hex[6..8])?
    } else {
        255
    };
    Ok(ColorValue { r, g, b, a })
}

/// Parse a typed [`ColorValue`] from JSON (`{r,g,b,a}` or `#RRGGBB`/`#RRGGBBAA`).
///
/// # Errors
/// Returns a descriptive message when channels are missing, non-integer, or out of `0..=255`.
pub fn parse_color_value(value: &Value) -> Result<ColorValue, String> {
    if let Some(s) = value.as_str() {
        return parse_hex_color(s);
    }
    let Some(obj) = value.as_object() else {
        return Err("color value must be an {r, g, b, a} object or #RRGGBB hex string".to_string());
    };
    for key in obj.keys() {
        if !matches!(key.as_str(), "r" | "g" | "b" | "a") {
            return Err(format!("unexpected color channel '{key}'"));
        }
    }
    let parse_ch = |name: &str| -> Result<u8, String> {
        let Some(raw) = obj.get(name) else {
            return Err(format!("missing color channel '{name}'"));
        };
        let Some(num) = raw.as_u64() else {
            return Err(format!("color channel '{name}' must be an integer 0..=255"));
        };
        u8::try_from(num).map_err(|_| format!("color channel '{name}' ({num}) exceeds 255"))
    };
    Ok(ColorValue {
        r: parse_ch("r")?,
        g: parse_ch("g")?,
        b: parse_ch("b")?,
        a: parse_ch("a")?,
    })
}

/// Parse a typed [`TypographyValue`] from JSON.
///
/// # Errors
/// Returns a descriptive message when required fields are missing or out of bounds.
pub fn parse_typography_value(value: &Value) -> Result<TypographyValue, String> {
    let Some(obj) = value.as_object() else {
        return Err("typography value must be an object".to_string());
    };
    for key in obj.keys() {
        if !matches!(
            key.as_str(),
            "font_family" | "font_size" | "line_height" | "font_weight" | "letter_spacing"
        ) {
            return Err(format!("unexpected typography field '{key}'"));
        }
    }
    let Some(font_family) = obj.get("font_family").and_then(Value::as_str) else {
        return Err("typography.font_family must be a string".to_string());
    };
    if font_family.trim().is_empty() {
        return Err("typography.font_family must be non-empty".to_string());
    }
    let font_size = parse_positive_f32(obj.get("font_size"), "typography.font_size")?;
    let line_height = parse_positive_f32(obj.get("line_height"), "typography.line_height")?;

    let Some(weight_raw) = obj.get("font_weight").and_then(Value::as_u64) else {
        return Err("typography.font_weight must be an integer in 1..=1000".to_string());
    };
    let font_weight = u16::try_from(weight_raw)
        .ok()
        .filter(|&w| (1..=1000).contains(&w))
        .ok_or_else(|| "typography.font_weight must be in 1..=1000".to_string())?;

    let letter_spacing = match obj.get("letter_spacing") {
        None | Some(Value::Null) => None,
        Some(raw) => {
            let Some(num) = raw.as_f64() else {
                return Err("typography.letter_spacing must be a number".to_string());
            };
            if !num.is_finite() {
                return Err("typography.letter_spacing must be finite".to_string());
            }
            #[allow(clippy::cast_possible_truncation)]
            let v = num as f32;
            if !v.is_finite() || v.abs() > MAX_COORDINATE {
                return Err("typography.letter_spacing exceeds coordinate bound".to_string());
            }
            Some(v)
        }
    };

    Ok(TypographyValue {
        font_family: font_family.to_string(),
        font_size,
        line_height,
        font_weight,
        letter_spacing,
    })
}

fn parse_positive_f32(raw: Option<&Value>, label: &str) -> Result<f32, String> {
    let Some(num) = raw.and_then(Value::as_f64) else {
        return Err(format!("{label} must be a number"));
    };
    if !num.is_finite() || num <= 0.0 {
        return Err(format!("{label} must be finite and greater than zero"));
    }
    #[allow(clippy::cast_possible_truncation)]
    let v = num as f32;
    if !v.is_finite() || v <= 0.0 || v > MAX_COORDINATE {
        return Err(format!("{label} exceeds coordinate bound"));
    }
    Ok(v)
}

/// Parse a non-negative bounded scalar (`spacing` or `radius`) from JSON.
///
/// # Errors
/// Returns a descriptive message when the value is missing, non-finite, negative, or exceeds [`MAX_COORDINATE`].
pub fn parse_non_negative_scalar(value: &Value, label: &str) -> Result<f32, String> {
    let Some(num) = value.as_f64() else {
        return Err(format!("{label} must be a number"));
    };
    if !num.is_finite() {
        return Err(format!("{label} must be finite"));
    }
    if num < 0.0 {
        return Err(format!("{label} cannot be negative"));
    }
    #[allow(clippy::cast_possible_truncation)]
    let v = num as f32;
    if !v.is_finite() || v > MAX_COORDINATE {
        return Err(format!("{label} exceeds coordinate bound"));
    }
    Ok(v)
}

/// CSS pixels per `rem` used for explicit unit mapping (DS01/DS03).
pub const PX_PER_REM: f32 = 16.0;

fn dimension_error(path: Option<&str>, message: String) -> String {
    match path {
        Some(p) => format!("{p}: {message}"),
        None => message,
    }
}

/// Parse a spacing/radius dimension with explicit units (px/rem) or legacy px number.
///
/// Rejects time units (`ms`, `s`) and unknown units with the provided full path.
///
/// # Errors
/// Returns a descriptive error string including `path` when provided.
pub fn parse_dimension_value(raw: &Value, path: Option<&str>) -> Result<f32, String> {
    if let Some(num) = raw.as_f64() {
        let v = parse_non_negative_scalar(
            &serde_json::json!(num),
            &dimension_error(path, "length".to_string()),
        )?;
        return Ok(v);
    }
    if let Some(text) = raw.as_str() {
        let trimmed = text.trim();
        let split = trimmed
            .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '+' || c == '-'))
            .unwrap_or(trimmed.len());
        let (num_part, unit_part) = trimmed.split_at(split);
        let unit = unit_part.to_ascii_lowercase();
        if unit == "ms" || unit == "s" {
            return Err(dimension_error(
                path,
                format!(
                    "time unit '{unit}' is not a length; '{trimmed}' cannot be used where a length (px or rem) is required"
                ),
            ));
        }
        if unit != "px" && unit != "rem" {
            return Err(dimension_error(
                path,
                format!(
                    "unsupported length unit '{unit_part}' in '{trimmed}' (supported: px, rem)"
                ),
            ));
        }
        let num: f64 = num_part
            .trim()
            .parse()
            .map_err(|_| dimension_error(path, format!("invalid length '{trimmed}'")))?;
        let v = parse_non_negative_scalar(
            &serde_json::json!(num),
            &dimension_error(path, "length".to_string()),
        )?;
        return Ok(if unit == "rem" { v * PX_PER_REM } else { v });
    }
    if let Some(obj) = raw.as_object() {
        for key in obj.keys() {
            if key != "value" && key != "unit" {
                return Err(dimension_error(
                    path,
                    format!("unexpected dimension field '{key}'"),
                ));
            }
        }
        let unit = obj
            .get("unit")
            .and_then(Value::as_str)
            .ok_or_else(|| {
                dimension_error(
                    path,
                    "dimension.unit must be a string ('px' or 'rem')".to_string(),
                )
            })?
            .trim()
            .to_ascii_lowercase();
        if unit == "ms" || unit == "s" {
            return Err(dimension_error(
                path,
                format!(
                    "time unit '{unit}' is not a length; time values cannot be used where a length (px or rem) is required"
                ),
            ));
        }
        if unit != "px" && unit != "rem" {
            return Err(dimension_error(
                path,
                format!("unsupported length unit '{unit}' (supported: px, rem)"),
            ));
        }
        let num = obj.get("value").and_then(Value::as_f64).ok_or_else(|| {
            dimension_error(path, "dimension.value must be a finite number".to_string())
        })?;
        let v = parse_non_negative_scalar(
            &serde_json::json!(num),
            &dimension_error(path, "length".to_string()),
        )?;
        return Ok(if unit == "rem" { v * PX_PER_REM } else { v });
    }
    Err(dimension_error(
        path,
        "length must be a number, a px/rem string, or an {value, unit} object".to_string(),
    ))
}

/// Parse a typed token value matching `kind`.
///
/// # Errors
/// Returns an error string when `value` does not conform to `kind`.
pub fn parse_typed_token_value(kind: TokenKind, value: &Value) -> Result<TypedTokenValue, String> {
    parse_typed_token_value_at(kind, value, None)
}

/// Parse a typed token value with an optional full token path used in error messages.
///
/// # Errors
/// Returns an error string when `value` does not conform to `kind`.
pub fn parse_typed_token_value_at(
    kind: TokenKind,
    value: &Value,
    path: Option<&str>,
) -> Result<TypedTokenValue, String> {
    match kind {
        TokenKind::Color => parse_color_value(value).map(TypedTokenValue::Color),
        TokenKind::Typography => parse_typography_value(value).map(TypedTokenValue::Typography),
        TokenKind::Spacing => parse_dimension_value(value, path).map(TypedTokenValue::Spacing),
        TokenKind::Radius => parse_dimension_value(value, path).map(TypedTokenValue::Radius),
        TokenKind::Number => value
            .as_f64()
            .filter(|v| v.abs() <= f64::from(MAX_COORDINATE))
            .map(TypedTokenValue::Number)
            .ok_or_else(|| {
                format!("number value must be a number from -{MAX_COORDINATE} to {MAX_COORDINATE}")
            }),
        TokenKind::Text => value
            .as_str()
            .filter(|v| v.chars().count() <= MAX_TOKEN_TEXT_CHARS)
            .map(|v| TypedTokenValue::Text(v.to_string()))
            .ok_or_else(|| {
                format!("text value must be a string of at most {MAX_TOKEN_TEXT_CHARS} characters")
            }),
        TokenKind::Boolean => value
            .as_bool()
            .map(TypedTokenValue::Boolean)
            .ok_or_else(|| "boolean value must be true or false".to_string()),
        TokenKind::Shadow => parse_shadow_value(value).map(TypedTokenValue::Shadow),
        TokenKind::FontFamily => value
            .as_str()
            .filter(|v| !v.trim().is_empty() && v.chars().count() <= MAX_TOKEN_TEXT_CHARS)
            .map(|v| TypedTokenValue::FontFamily(v.to_string()))
            .ok_or_else(|| "font_family value must be the name of a family".to_string()),
        TokenKind::FontWeight => value
            .as_f64()
            .filter(|v| v.fract() == 0.0 && (1.0..=1000.0).contains(v))
            .map(|v| {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let weight = v as u16;
                TypedTokenValue::FontWeight(weight)
            })
            .ok_or_else(|| "font_weight value must be a whole number from 1 to 1000".to_string()),
        TokenKind::TextCase => value
            .as_str()
            .and_then(|v| TOKEN_TEXT_CASES.iter().find(|case| **case == v))
            .map(|case| TypedTokenValue::TextCase(case))
            .ok_or_else(|| {
                format!(
                    "text_case value must be one of {}",
                    TOKEN_TEXT_CASES.join(", ")
                )
            }),
    }
}

/// The rules of a layer's own shadows; the colors are read as those of color tokens.
fn parse_shadow_value(value: &Value) -> Result<Vec<TokenShadow>, String> {
    let list = value
        .as_array()
        .ok_or_else(|| "shadow value must be a list of shadows".to_string())?;
    list.iter()
        .enumerate()
        .map(|(index, raw)| {
            let wrong = |what: &str| format!("shadow {}: {what}", index + 1);
            let inner = match raw.get("kind").and_then(Value::as_str) {
                Some("inner") => true,
                Some("outer") => false,
                _ => return Err(wrong("kind must be inner or outer")),
            };
            let size = |key: &str, low: f32| {
                raw.get(key)
                    .and_then(Value::as_f64)
                    .filter(|v| (f64::from(low)..=f64::from(MAX_COORDINATE)).contains(v))
                    .map(|v| {
                        #[allow(clippy::cast_possible_truncation)]
                        let size = v as f32;
                        size
                    })
                    .ok_or_else(|| wrong(&format!("{key} is invalid")))
            };
            let color = parse_color_value(raw.get("color").unwrap_or(&Value::Null))
                .map_err(|message| wrong(&message))?;
            Ok(TokenShadow {
                inner,
                offset_x: size("offset_x", -MAX_COORDINATE)?,
                offset_y: size("offset_y", -MAX_COORDINATE)?,
                blur: size("blur", 0.0)?,
                spread: size("spread", 0.0)?,
                color,
            })
        })
        .collect()
}

/// Inspect a mode JSON entry for `{"alias": "<token_id>"}`.
///
/// Returns `None` if `value` is not an alias entry; `Some(Ok(id))` if it is a valid
/// alias entry; `Some(Err(msg))` if it has an `"alias"` key with invalid shape.
#[must_use]
pub fn parse_mode_alias(value: &Value) -> Option<Result<Id, String>> {
    let obj = value.as_object()?;
    let alias_val = obj.get("alias")?;
    if obj.len() > 1 {
        return Some(Err("mode alias object may only contain 'alias'".to_string()));
    }
    let Some(raw_id) = alias_val.as_str() else {
        return Some(Err("mode alias must be a token id string".to_string()));
    };
    match Id::parse(raw_id) {
        Ok(id) => Some(Ok(id)),
        Err(err) => Some(Err(err.to_string())),
    }
}

fn is_empty_json_object_or_null(value: &Value) -> bool {
    value.is_null() || value.as_object().is_some_and(Map::is_empty)
}

/// What the tiers allow a token to take its value from (DS01).
pub(crate) fn tier_alias_error(
    source: &Token,
    target: Option<&Token>,
    target_id: &Id,
    path: &str,
) -> crate::Result<()> {
    let target_tier = target.and_then(|t| t.tier.as_deref());
    if source.tier.as_deref() == Some("base") {
        return Err(ValidationError::InvalidFormat(format!(
            "token '{}' ({path}): base token cannot alias token '{}'; base tier must hold concrete values",
            source.name, target_id
        )));
    }
    if source.tier.as_deref() == Some("semantic") && target_tier == Some("component") {
        return Err(ValidationError::InvalidFormat(format!(
            "token '{}' ({path}): semantic token cannot alias component token '{}'",
            source.name, target_id
        )));
    }
    Ok(())
}

/// Validate all tokens, alias graphs (top-level and per-theme), and node token bindings.
///
/// # Errors
/// Returns [`ValidationError`] on invalid token names, invalid typed values, unknown aliases,
/// kind mismatches, alias cycles, or dangling/mismatched node token bindings.
pub fn validate_tokens(
    tokens: &[Token],
    pages: &[Page],
    components: &[Component],
) -> crate::Result<()> {
    let token_map: BTreeMap<&str, &Token> = tokens.iter().map(|t| (t.id.as_str(), t)).collect();

    let valid_tier = |tier: &Option<String>| match tier.as_deref() {
        None => Ok(None),
        Some("base") => Ok(Some("base")),
        Some("semantic") => Ok(Some("semantic")),
        Some("component") => Ok(Some("component")),
        Some(other) => Err(ValidationError::InvalidFormat(format!(
            "unknown token tier '{other}'; expected base, semantic, or component"
        ))),
    };
    let check_tier_alias = |source: &Token, target_id: &Id, path: &str| -> crate::Result<()> {
        tier_alias_error(
            source,
            token_map.get(target_id.as_str()).copied(),
            target_id,
            path,
        )
    };

    for (ti, token) in tokens.iter().enumerate() {
        let token_path = format!("tokens[{ti}]");
        if token.name.trim().is_empty() {
            return Err(ValidationError::InvalidFormat(format!(
                "token {} name must be non-empty",
                token.id
            )));
        }
        valid_tier(&token.tier).map_err(|e| {
            ValidationError::InvalidFormat(format!(
                "token '{}' ({token_path}.tier): {e}",
                token.name
            ))
        })?;
        if let Some(alias) = &token.alias {
            Id::parse(alias.as_str())?;
            check_tier_alias(token, alias, &format!("{token_path}.alias"))?;
            if !is_empty_json_object_or_null(&token.value) {
                let value_path = format!("{token_path}.value");
                parse_typed_token_value_at(token.kind, &token.value, Some(&value_path)).map_err(
                    |msg| ValidationError::InvalidFormat(format!("token '{}' {msg}", token.name)),
                )?;
            }
        } else {
            let has_mode_values = token
                .modes
                .as_ref()
                .is_some_and(|m| m.light.is_some() || m.dark.is_some());
            if !(is_empty_json_object_or_null(&token.value) && has_mode_values) {
                let value_path = format!("{token_path}.value");
                parse_typed_token_value_at(token.kind, &token.value, Some(&value_path)).map_err(
                    |msg| ValidationError::InvalidFormat(format!("token '{}' {msg}", token.name)),
                )?;
            }
        }

        if let Some(modes) = &token.modes {
            for (theme_name, mode_val) in [("light", &modes.light), ("dark", &modes.dark)] {
                let Some(entry) = mode_val else {
                    continue;
                };
                let mode_path = format!("{token_path}.modes.{theme_name}");
                if let Some(alias_res) = parse_mode_alias(entry) {
                    let target_id = alias_res.map_err(|msg| {
                        ValidationError::InvalidFormat(format!(
                            "token '{}' ({mode_path}): {msg}",
                            token.name
                        ))
                    })?;
                    let target = token_map
                        .get(target_id.as_str())
                        .ok_or(ValidationError::UnknownAlias(target_id.clone()))?;
                    if target.kind != token.kind {
                        return Err(ValidationError::AliasTypeMismatch(token.id.clone()));
                    }
                    check_tier_alias(token, &target_id, &mode_path)?;
                } else {
                    parse_typed_token_value_at(token.kind, entry, Some(&mode_path)).map_err(
                        |msg| {
                            ValidationError::InvalidFormat(format!("token '{}' {msg}", token.name))
                        },
                    )?;
                }
            }
        }
    }

    // Validate top-level alias graph and per-theme effective alias graphs for cycles & types.
    for token in tokens {
        check_top_level_alias_acyclic(token, &token_map)?;
        check_theme_alias_acyclic(token, ArtworkTheme::Light, &token_map)?;
        check_theme_alias_acyclic(token, ArtworkTheme::Dark, &token_map)?;
    }

    // Validate node token bindings across pages and components.
    for page in pages {
        validate_nodes_token_bindings(&page.nodes, &token_map)?;
    }
    for component in components {
        validate_nodes_token_bindings(&component.nodes, &token_map)?;
    }

    Ok(())
}

fn check_top_level_alias_acyclic(token: &Token, map: &BTreeMap<&str, &Token>) -> crate::Result<()> {
    let mut current = token;
    let mut path: HashSet<String> = HashSet::new();
    while let Some(alias_id) = &current.alias {
        if !path.insert(current.id.as_str().to_string()) {
            return Err(ValidationError::AliasCycle(current.id.clone()));
        }
        let next = map
            .get(alias_id.as_str())
            .ok_or_else(|| ValidationError::UnknownAlias(alias_id.clone()))?;
        if next.kind != current.kind {
            return Err(ValidationError::AliasTypeMismatch(current.id.clone()));
        }
        if path.contains(next.id.as_str()) {
            return Err(ValidationError::AliasCycle(next.id.clone()));
        }
        current = next;
    }
    Ok(())
}

pub(crate) fn effective_mode_alias(token: &Token, theme: ArtworkTheme) -> Option<Id> {
    if let Some(modes) = &token.modes
        && let Some(entry) = modes.get(theme)
    {
        return parse_mode_alias(entry).and_then(Result::ok);
    }
    token.alias.clone()
}

fn check_theme_alias_acyclic(
    token: &Token,
    theme: ArtworkTheme,
    map: &BTreeMap<&str, &Token>,
) -> crate::Result<()> {
    let mut current = token;
    let mut path: HashSet<String> = HashSet::new();
    while let Some(alias_id) = effective_mode_alias(current, theme) {
        if !path.insert(current.id.as_str().to_string()) {
            return Err(ValidationError::AliasCycle(current.id.clone()));
        }
        let next = map
            .get(alias_id.as_str())
            .ok_or_else(|| ValidationError::UnknownAlias(alias_id.clone()))?;
        if next.kind != current.kind {
            return Err(ValidationError::AliasTypeMismatch(current.id.clone()));
        }
        if path.contains(next.id.as_str()) {
            return Err(ValidationError::AliasCycle(next.id.clone()));
        }
        current = next;
    }
    Ok(())
}

fn validate_nodes_token_bindings(
    nodes: &[Node],
    token_map: &BTreeMap<&str, &Token>,
) -> crate::Result<()> {
    for node in nodes {
        // A baseline grid can take its step from a text style.
        if let Some(tid) = node
            .baseline_grid
            .as_ref()
            .and_then(|grid| grid.typography_token_id.as_ref())
        {
            let token = token_map
                .get(tid.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(tid.clone()))?;
            if token.kind != TokenKind::Typography {
                return Err(ValidationError::AliasTypeMismatch(tid.clone()));
            }
        }
        for used in node.surface.iter().flat_map(item_token_uses) {
            let tid = Id::parse(&used.token_id)?;
            let token = token_map
                .get(tid.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(tid.clone()))?;
            let fits = match used.property {
                ItemTokenProperty::Color => token.kind == TokenKind::Color,
                ItemTokenProperty::Width => TokenBindingProperty::Width.accepts(token.kind),
            };
            if !fits {
                return Err(ValidationError::AliasTypeMismatch(tid));
            }
        }
        let Some(bindings) = &node.token_bindings else {
            continue;
        };
        for (prop, tid) in bindings.ids() {
            Id::parse(tid.as_str())?;
            let token = token_map
                .get(tid.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(tid.clone()))?;
            if !prop.accepts(token.kind) {
                return Err(ValidationError::AliasTypeMismatch(tid.clone()));
            }
        }
    }
    Ok(())
}

fn empty_mode_value(name: &str, theme: ArtworkTheme, trail: &[Id]) -> ValidationError {
    let chain = trail
        .iter()
        .map(Id::as_str)
        .collect::<Vec<_>>()
        .join(" -> ");
    ValidationError::InvalidFormat(format!(
        "token '{name}' has an empty {theme:?} mode value; chain: {chain}"
    ))
}

/// Resolve a token's typed value for the specified [`ArtworkTheme`].
///
/// Follows top-level and per-theme alias chains with cycle protection.
///
/// # Errors
/// Returns [`ValidationError`] if the token or an alias is unknown, cyclic, mismatched in kind,
/// or has an invalid value.
pub fn resolve_token(
    tokens: &[Token],
    token_id: &Id,
    theme: ArtworkTheme,
) -> crate::Result<ResolvedToken> {
    resolve_token_in(tokens, token_id, theme, &ModeMap::new())
}

/// [`resolve_token`] in the modes in force where the value is used (`modes::modes_at`).
///
/// # Errors
/// As [`resolve_token`].
pub fn resolve_token_in(
    tokens: &[Token],
    token_id: &Id,
    theme: ArtworkTheme,
    choice: &ModeMap,
) -> crate::Result<ResolvedToken> {
    let map: BTreeMap<&str, &Token> = tokens.iter().map(|t| (t.id.as_str(), t)).collect();
    // A token is looked at as it is in the modes in force.
    let at = |id: &str| map.get(id).map(|token| token_in_mode(token, choice, theme));
    let start = map
        .get(token_id.as_str())
        .copied()
        .ok_or_else(|| ValidationError::DanglingReference(token_id.clone()))?;

    let other_theme = match theme {
        ArtworkTheme::Light => ArtworkTheme::Dark,
        ArtworkTheme::Dark => ArtworkTheme::Light,
    };

    let mut current = token_in_mode(start, choice, theme);
    let mut visited: HashSet<String> = HashSet::new();
    let mut trail: Vec<Id> = vec![start.id.clone()];
    let mut missing_theme_value = false;
    let mut used_fallback = false;

    loop {
        if !visited.insert(current.id.as_str().to_string()) {
            return Err(ValidationError::AliasCycle(current.id.clone()));
        }

        if let Some(modes) = &current.modes {
            if let Some(entry) = modes.get(theme) {
                if is_empty_json_object_or_null(entry) {
                    return Err(empty_mode_value(&current.name, theme, &trail));
                }
                if let Some(alias_res) = parse_mode_alias(entry) {
                    let next_id = alias_res.map_err(ValidationError::InvalidFormat)?;
                    let next = at(next_id.as_str())
                        .ok_or_else(|| ValidationError::UnknownAlias(next_id.clone()))?;
                    if next.kind != current.kind {
                        return Err(ValidationError::AliasTypeMismatch(current.id.clone()));
                    }
                    if visited.contains(next.id.as_str()) {
                        return Err(ValidationError::AliasCycle(next.id.clone()));
                    }
                    trail.push(next.id.clone());
                    current = next;
                    continue;
                }
                let value = parse_typed_token_value(current.kind, entry).map_err(|msg| {
                    ValidationError::InvalidFormat(format!("token {}: {msg}", current.id))
                })?;
                return Ok(ResolvedToken {
                    id: start.id.clone(),
                    kind: start.kind,
                    theme,
                    value,
                    alias_trail: trail,
                    missing_theme_value,
                    used_fallback,
                });
            }
            if modes.get(other_theme).is_some() {
                missing_theme_value = true;
            }
        }

        if let Some(alias_id) = &current.alias {
            let next = at(alias_id.as_str())
                .ok_or_else(|| ValidationError::UnknownAlias(alias_id.clone()))?;
            if next.kind != current.kind {
                return Err(ValidationError::AliasTypeMismatch(current.id.clone()));
            }
            if visited.contains(next.id.as_str()) {
                return Err(ValidationError::AliasCycle(next.id.clone()));
            }
            trail.push(next.id.clone());
            current = next;
            continue;
        }

        if current.modes.is_some() {
            used_fallback = true;
        }
        if is_empty_json_object_or_null(&current.value) {
            let chain = trail
                .iter()
                .map(Id::as_str)
                .collect::<Vec<_>>()
                .join(" -> ");
            return Err(ValidationError::InvalidFormat(format!(
                "token '{}' has no value for artwork theme '{:?}' and no explicit fallback; chain: {chain}",
                current.name, theme
            )));
        }
        let value = parse_typed_token_value(current.kind, &current.value).map_err(|msg| {
            ValidationError::InvalidFormat(format!("token {}: {msg}", current.id))
        })?;
        return Ok(ResolvedToken {
            id: start.id.clone(),
            kind: start.kind,
            theme,
            value,
            alias_trail: trail,
            missing_theme_value,
            used_fallback,
        });
    }
}

/// Check whether setting `token_id`'s alias to `candidate_alias` would introduce a cycle.
#[must_use]
pub fn would_create_alias_cycle(tokens: &[Token], token_id: &Id, candidate_alias: &Id) -> bool {
    if token_id == candidate_alias {
        return true;
    }
    let map: BTreeMap<&str, &Token> = tokens.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut visited: HashSet<&str> = HashSet::new();
    visited.insert(token_id.as_str());
    let mut stack: Vec<&str> = vec![candidate_alias.as_str()];
    while let Some(curr_id) = stack.pop() {
        if !visited.insert(curr_id) {
            return true;
        }
        let Some(tok) = map.get(curr_id) else {
            continue;
        };
        if let Some(alias) = &tok.alias {
            stack.push(alias.as_str());
        }
        if let Some(modes) = &tok.modes {
            if let Some(light) = &modes.light
                && let Some(Ok(id)) = parse_mode_alias(light)
                && let Some(found) = map.get(id.as_str())
            {
                stack.push(found.id.as_str());
            }
            if let Some(dark) = &modes.dark
                && let Some(Ok(id)) = parse_mode_alias(dark)
                && let Some(found) = map.get(id.as_str())
            {
                stack.push(found.id.as_str());
            }
        }
    }
    false
}

/// Compute WCAG 2.1 contrast ratio between foreground and background colors (with alpha over bg).
#[must_use]
pub fn contrast_ratio(fg: ColorValue, bg: ColorValue) -> f64 {
    let alpha = f64::from(fg.a) / 255.0;
    let r = f64::from(fg.r) * alpha + f64::from(bg.r) * (1.0 - alpha);
    let g = f64::from(fg.g) * alpha + f64::from(bg.g) * (1.0 - alpha);
    let b = f64::from(fg.b) * alpha + f64::from(bg.b) * (1.0 - alpha);

    let l1 = relative_luminance(r / 255.0, g / 255.0, b / 255.0);
    let l2 = relative_luminance(
        f64::from(bg.r) / 255.0,
        f64::from(bg.g) / 255.0,
        f64::from(bg.b) / 255.0,
    );
    let (lighter, darker) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (lighter + 0.05) / (darker + 0.05)
}

fn linearize_channel(c: f64) -> f64 {
    if c <= 0.03928 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn relative_luminance(r: f64, g: f64, b: f64) -> f64 {
    0.2126 * linearize_channel(r) + 0.7152 * linearize_channel(g) + 0.0722 * linearize_channel(b)
}

/// Inspect which tokens alias `token_id` and which nodes bind to it.
#[must_use]
pub fn token_usage(document: &Document, token_id: &Id) -> TokenUsage {
    let mut usage = TokenUsage::default();
    for token in &document.tokens {
        let aliases_directly = token.alias.as_ref() == Some(token_id);
        let aliases_in_mode = token.modes.as_ref().is_some_and(|m| {
            [&m.light, &m.dark].into_iter().flatten().any(|entry| {
                parse_mode_alias(entry).and_then(Result::ok).as_ref() == Some(token_id)
            })
        });
        let aliases_in_value = token.mode_values.values().any(|entry| {
            let themed = entry
                .modes
                .iter()
                .flat_map(|m| [&m.light, &m.dark])
                .flatten();
            entry.alias.as_ref() == Some(token_id)
                || themed
                    .filter_map(|value| parse_mode_alias(value).and_then(Result::ok))
                    .any(|alias| alias == *token_id)
        });
        if aliases_directly || aliases_in_mode || aliases_in_value {
            usage.aliased_by.push(token.id.clone());
        }
    }

    // A value of a property names no slot: a yes/no variable shows a layer, any other gives words.
    let value_slot = if document
        .tokens
        .iter()
        .any(|token| &token.id == token_id && token.kind == TokenKind::Boolean)
    {
        TokenBindingProperty::Visible
    } else {
        TokenBindingProperty::Characters
    };
    for page in &document.manifest.pages {
        for node in &page.nodes {
            node_token_refs(
                node,
                token_id,
                value_slot,
                |property, override_key, item| {
                    usage.node_bindings.push(TokenNodeBindingRef {
                        page_id: Some(page.id.clone()),
                        component_id: None,
                        node_id: node.id.clone(),
                        property,
                        override_key,
                        item,
                    });
                },
            );
        }
    }
    for component in &document.components {
        for node in &component.nodes {
            node_token_refs(
                node,
                token_id,
                value_slot,
                |property, override_key, item| {
                    usage.node_bindings.push(TokenNodeBindingRef {
                        page_id: None,
                        component_id: Some(component.id.clone()),
                        node_id: node.id.clone(),
                        property,
                        override_key,
                        item,
                    });
                },
            );
        }
    }
    usage
}

/// The places of a map of values keyed as overrides are that name a token. What an instance changed
/// and what a variant of a component sets are such maps: every reader of the tokens in one of them
/// asks here, so that no kind of value is left out of one of them.
fn value_token_refs(
    values: &BTreeMap<String, Value>,
    value_slot: impl Fn(&str) -> TokenBindingProperty,
    mut found: impl FnMut(&str, TokenBindingProperty, &str, Option<SurfaceItemRef>),
) {
    for (key, value) in values {
        let Some(name) = value.get("token_id").and_then(Value::as_str) else {
            continue;
        };
        let property = if key.contains("token_bindings.") {
            key.rsplit('.').next().and_then(TokenBindingProperty::parse)
        } else {
            Some(value_slot(name))
        };
        if let Some(property) = property {
            found(name, property, key, None);
        }
    }
    // A look value: the tokens of its items, as of a layer's own surface.
    for (key, value) in values {
        for used in value_item_uses(key, value) {
            let property = match used.property {
                ItemTokenProperty::Color => TokenBindingProperty::Fill,
                ItemTokenProperty::Width => TokenBindingProperty::Width,
            };
            found(&used.token_id, property, key, Some(used.at));
        }
    }
}

/// The token references on the items of a look value; none for any other key.
fn value_item_uses(key: &str, value: &Value) -> Vec<crate::surface_tokens::ItemTokenUse> {
    let mut surface = crate::surface::NodeSurface::default();
    match crate::instance_values::override_property(key) {
        "surface.fills" => surface.fills = serde_json::from_value(value.clone()).ok(),
        "surface.strokes" => surface.strokes = serde_json::from_value(value.clone()).ok(),
        "surface.shadows" => surface.shadows = serde_json::from_value(value.clone()).ok(),
        _ => return Vec::new(),
    }
    item_token_uses(&surface)
}

/// Every token a map of keyed values names.
#[must_use]
pub fn value_token_ids(values: &BTreeMap<String, Value>) -> BTreeSet<String> {
    let mut named = BTreeSet::new();
    value_token_refs(
        values,
        |_| TokenBindingProperty::Characters,
        |name, _, _, _| {
            named.insert(name.to_string());
        },
    );
    named
}

/// Whether a variant of a component sets the token on one of its layers.
#[must_use]
pub fn variant_uses_token(component: &Component, token_id: &Id) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| value_token_ids(&variant.properties).contains(token_id.as_str()))
}

/// The values of `node` that use `token_id`: its bindings, then what its overrides bind.
fn node_token_refs(
    node: &Node,
    token_id: &Id,
    value_slot: TokenBindingProperty,
    mut found: impl FnMut(TokenBindingProperty, Option<String>, Option<SurfaceItemRef>),
) {
    if let Some(bindings) = &node.token_bindings {
        for (property, id) in bindings.ids() {
            if id == token_id {
                found(property, None, None);
            }
        }
    }
    value_token_refs(
        &node.overrides,
        |_| value_slot,
        |name, property, key, item| {
            if name == token_id.as_str() {
                found(property, Some(key.to_string()), item);
            }
        },
    );
    for used in node.surface.iter().flat_map(item_token_uses) {
        if used.token_id != token_id.as_str() {
            continue;
        }
        let property = match used.property {
            ItemTokenProperty::Color => TokenBindingProperty::Fill,
            ItemTokenProperty::Width => TokenBindingProperty::Width,
        };
        found(property, None, Some(used.at));
    }
}

fn override_token_id(node: &Node, key: &str) -> Option<Id> {
    let val = node.overrides.get(key)?;
    let obj = val.as_object()?;
    let raw = obj.get("token_id")?.as_str()?;
    Id::parse(raw).ok()
}

/// The token that sets `property` of a layer: its override, else its binding.
#[must_use]
pub fn bound_token_id(node: &Node, property: TokenBindingProperty) -> Option<Id> {
    if node.overrides.is_empty() {
        return node.token_bindings.as_ref()?.get(property).cloned();
    }
    override_token_id(node, &format!("token_bindings.{}", property.as_str()))
        .or_else(|| node.token_bindings.as_ref()?.get(property).cloned())
}

fn bound_value(
    document: &Document,
    node: &Node,
    property: TokenBindingProperty,
    theme: ArtworkTheme,
) -> Option<TypedTokenValue> {
    let id = bound_token_id(node, property)?;
    resolve_token_in(&document.tokens, &id, theme, &modes_at(document, node))
        .ok()
        .map(|resolved| resolved.value)
}

/// A gap, a padding or a radius: a variable may hold a negative number, the field may not.
fn bound_space(
    document: &Document,
    node: &Node,
    property: TokenBindingProperty,
    theme: ArtworkTheme,
) -> Option<f32> {
    bound_value(document, node, property, theme)?
        .number()
        .map(|v| v.max(0.0))
}

/// Resolve effective [`Paint`] for a node in the given [`ArtworkTheme`].
#[must_use]
pub fn resolve_node_paint(document: &Document, node: &Node, theme: ArtworkTheme) -> Paint {
    if let Some(local) = node.overrides.get("paint") {
        if let Ok(paint) = serde_json::from_value::<Paint>(local.clone()) {
            return paint;
        }
        if let Some(obj) = local.as_object() {
            if obj.get("kind").and_then(Value::as_str) == Some("solid")
                && let Ok(c) = parse_color_value(&serde_json::json!({
                    "r": obj.get("r"),
                    "g": obj.get("g"),
                    "b": obj.get("b"),
                    "a": obj.get("a"),
                }))
            {
                return Paint::Solid {
                    r: c.r,
                    g: c.g,
                    b: c.b,
                    a: c.a,
                };
            }
            if obj.get("kind").and_then(Value::as_str) == Some("none") {
                return Paint::None;
            }
        }
    }
    if let Some(TypedTokenValue::Color(c)) =
        bound_value(document, node, TokenBindingProperty::Fill, theme)
    {
        let c = color_with_factor(
            Rgba {
                r: c.r,
                g: c.g,
                b: c.b,
                a: c.a,
            },
            node.fill_color_opacity,
        );
        return Paint::Solid {
            r: c.r,
            g: c.g,
            b: c.b,
            a: c.a,
        };
    }
    node.paint.clone()
}

/// The text style a layer is drawn with: its override, else its typography token, with the values
/// that variables set on top. `None`: no style, the layer's own text values apply
/// ([`crate::with_bound_values`] sets them).
#[must_use]
pub fn resolve_node_typography(
    document: &Document,
    node: &Node,
    theme: ArtworkTheme,
) -> Option<TypographyValue> {
    let style = node_text_style(document, node, theme)?;
    Some(with_text_variables(document, node, style, theme))
}

fn with_text_variables(
    document: &Document,
    node: &Node,
    mut style: TypographyValue,
    theme: ArtworkTheme,
) -> TypographyValue {
    let number = |property| bound_value(document, node, property, theme)?.number();
    if let Some(v) = number(TokenBindingProperty::FontSize) {
        style.font_size = variables::font_size_in_range(v);
    }
    if let Some(v) = number(TokenBindingProperty::LineHeight) {
        style.line_height = variables::line_height_in_range(v);
    }
    if let Some(v) = number(TokenBindingProperty::LetterSpacing) {
        style.letter_spacing = Some(variables::length_in_range(v));
    }
    if let Some(v) = number(TokenBindingProperty::FontWeight) {
        style.font_weight = variables::weight_in_range(v);
    }
    // A family that is not there leaves the face of the style.
    if let Some(TypedTokenValue::Text(family) | TypedTokenValue::FontFamily(family)) =
        bound_value(document, node, TokenBindingProperty::FontFamily, theme)
        && variables::family_face(&family, style.font_weight, &document.fonts).is_some()
    {
        style.font_family = family;
    }
    style
}

fn node_text_style(
    document: &Document,
    node: &Node,
    theme: ArtworkTheme,
) -> Option<TypographyValue> {
    if let Some(local) = node.overrides.get("typography")
        && let Ok(typo) = parse_typography_value(local)
    {
        return Some(typo);
    }
    if let Some(TypedTokenValue::Typography(t)) =
        bound_value(document, node, TokenBindingProperty::Typography, theme)
    {
        return Some(t);
    }
    None
}

/// Resolve effective [`Layout`] (applying bound `gap` and `padding` spacing tokens) for a node.
#[must_use]
pub fn resolve_node_layout(document: &Document, node: &Node, theme: ArtworkTheme) -> Layout {
    let mut layout = node.layout.clone();
    let space = |property| bound_space(document, node, property, theme);
    match &mut layout {
        Layout::None => {}
        Layout::Row { gap, padding, .. }
        | Layout::Column { gap, padding, .. }
        | Layout::Wrap { gap, padding, .. }
        | Layout::Grid { gap, padding, .. } => {
            if let Some(g) = space(TokenBindingProperty::Gap) {
                *gap = g;
            }
            // A variable of one side wins over the one of the whole padding.
            let all = space(TokenBindingProperty::Padding);
            for (property, side) in [
                (TokenBindingProperty::PaddingTop, &mut padding.top),
                (TokenBindingProperty::PaddingRight, &mut padding.right),
                (TokenBindingProperty::PaddingBottom, &mut padding.bottom),
                (TokenBindingProperty::PaddingLeft, &mut padding.left),
            ] {
                if let Some(v) = space(property).or(all) {
                    *side = v;
                }
            }
        }
    }
    if let Layout::Wrap { row_gap, .. } | Layout::Grid { row_gap, .. } = &mut layout
        && let Some(g) = space(TokenBindingProperty::RowGap)
    {
        *row_gap = g;
    }
    layout
}

/// The corners of a layer whose radius comes from a token or an override: `radius` replaces the
/// layer's `own` radii, and the smoothing stays. `None` when there is nothing to round and nothing
/// to replace.
#[must_use]
pub fn corners_with_radius(own: Option<&CornerRadii>, radius: f32) -> Option<CornerRadii> {
    if own.is_none() && radius <= 0.0 {
        return None;
    }
    Some(CornerRadii {
        radii: [radius; 4],
        smooth: own.map_or(0.0, |corners| corners.smooth),
        proportion_lock: own.is_some_and(|corners| corners.proportion_lock),
    })
}

/// The corners that a token or an override gives `node`, or `None` when it is drawn with its own.
#[must_use]
pub fn resolve_node_corners(
    document: &Document,
    node: &Node,
    theme: ArtworkTheme,
) -> Option<CornerRadii> {
    let radius = resolve_node_radius(document, node, theme)?;
    let own = node.surface.as_ref().and_then(|s| s.corners.as_ref());
    corners_with_radius(own, radius)
}

/// Resolve effective corner radius for a node in the given [`ArtworkTheme`], if bound.
#[must_use]
pub fn resolve_node_radius(document: &Document, node: &Node, theme: ArtworkTheme) -> Option<f32> {
    if let Some(local) = node.overrides.get("radius")
        && let Ok(v) = parse_non_negative_scalar(local, "radius")
    {
        return Some(v);
    }
    bound_space(document, node, TokenBindingProperty::Radius, theme)
}
