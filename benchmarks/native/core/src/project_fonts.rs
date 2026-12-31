//! Fonts kept in the project (`fonts.project.1`). Mirrors `projectFonts.ts`.
//!
//! `Document.fonts` lists the files; the bytes are assets of the project under the same SHA-256.
//! A layer names a face as `font:<sha256>@<weight>` in `text.font_id`; a text style names a family
//! and a weight. `format_version` stays 1 and the key is omitted when there are no fonts.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::text_runs::{BaseFace, StyledRange, base_face, parse_runs, run_face};

use crate::{
    ArtworkTheme, Component, Document, Id, Node, ResolvedValues, Token, TokenBindingProperty,
    bound_node, is_inter,
};

pub const PROJECT_FONTS_FEATURE: &str = "fonts.project.1";
pub const PROJECT_FACE_PREFIX: &str = "font:";
pub const MAX_PROJECT_FONTS: usize = 32;
pub const MAX_FAMILY_CHARS: usize = 80;
pub const MAX_FONT_NAME_CHARS: usize = 200;
pub const MAX_LICENSE_CHARS: usize = 500;
/// What is stored when the user states no licence.
pub const LICENSE_NOT_STATED: &str = "not stated";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FontSource {
    /// A file of the user's own.
    File,
    /// A file of `google/fonts` at one commit.
    GoogleFonts { commit: String, path: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectFont {
    pub sha256: String,
    pub family: String,
    /// The file name it came from.
    pub name: String,
    /// Weight of a static file, default weight of a variable one.
    pub weight: u16,
    /// Lowest and highest weight of a variable file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight_range: Option<[u16; 2]>,
    pub license: String,
    pub source: FontSource,
}

impl ProjectFont {
    /// The weight this file draws when `weight` is asked for.
    #[must_use]
    pub fn weight_for(&self, weight: u16) -> u16 {
        self.weight_range
            .map_or(self.weight, |[low, high]| weight.clamp(low, high))
    }
}

fn is_hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// The hash and the weight a project face id names.
#[must_use]
pub fn parse_project_face(font_id: &str) -> Option<(&str, u16)> {
    let (sha256, weight) = font_id.strip_prefix(PROJECT_FACE_PREFIX)?.split_once('@')?;
    // Digits only, one to four: `parse` alone would also take "+400" and "00400", which TypeScript refuses.
    let digits = (1..=4).contains(&weight.len()) && weight.bytes().all(|b| b.is_ascii_digit());
    let weight = weight.parse::<u16>().ok().filter(|_| digits)?;
    (is_hex(sha256, 64) && (1..=1000).contains(&weight)).then_some((sha256, weight))
}

#[must_use]
pub fn project_face_id(sha256: &str, weight: u16) -> String {
    format!("{PROJECT_FACE_PREFIX}{sha256}@{weight}")
}

/// The face a family and a weight are drawn with: the nearest weight, halfway the heavier one.
#[must_use]
pub fn project_face(fonts: &[ProjectFont], family: &str, weight: u16) -> Option<String> {
    let family = family.trim().to_lowercase();
    fonts
        .iter()
        .filter(|font| font.family.to_lowercase() == family)
        .map(|font| (font, font.weight_for(weight)))
        .min_by_key(|(_, drawn)| (drawn.abs_diff(weight), u16::MAX - drawn))
        .map(|(font, drawn)| project_face_id(&font.sha256, drawn))
}

fn is_plain(value: &str, max: usize) -> bool {
    !value.is_empty() && value.chars().count() <= max && !value.chars().any(char::is_control)
}

/// A family name goes into style sheets and font lists.
fn is_family(value: &str) -> bool {
    is_plain(value, MAX_FAMILY_CHARS)
        && value.trim() == value
        && !value.contains(['"', '\\', '<', '>', '{', '}', ';'])
        && !is_inter(value)
        && !["noto sans hebrew", "amiri"].contains(&value.to_lowercase().as_str())
        && !value.to_lowercase().starts_with(PROJECT_FACE_PREFIX)
}

/// Why the list of fonts is not valid.
#[must_use]
pub fn project_fonts_error(fonts: &[ProjectFont]) -> Option<String> {
    if fonts.len() > MAX_PROJECT_FONTS {
        return Some(format!(
            "document.fonts has more than {MAX_PROJECT_FONTS} entries"
        ));
    }
    for (index, font) in fonts.iter().enumerate() {
        let weights = font.weight_range.unwrap_or([font.weight, font.weight]);
        let field = if !is_hex(&font.sha256, 64) {
            Some("sha256")
        } else if !is_family(&font.family) {
            Some("family")
        } else if !is_plain(&font.name, MAX_FONT_NAME_CHARS) {
            Some("name")
        } else if !(1..=1000).contains(&font.weight) {
            Some("weight")
        } else if font.weight_range.is_some_and(|[low, high]| {
            !(1 <= low && low < high && high <= 1000 && (low..=high).contains(&font.weight))
        }) {
            Some("weight_range")
        } else if !is_plain(&font.license, MAX_LICENSE_CHARS) {
            Some("license")
        } else if matches!(&font.source, FontSource::GoogleFonts { commit, path }
            if !is_hex(commit, 40) || !is_plain(path, MAX_FONT_NAME_CHARS) || path.contains(".."))
        {
            Some("source")
        } else {
            None
        };
        if let Some(field) = field {
            return Some(format!("document.fonts[{index}].{field} is not valid"));
        }
        for other in &fonts[..index] {
            let theirs = other.weight_range.unwrap_or([other.weight, other.weight]);
            if other.sha256 == font.sha256 {
                return Some(format!("document.fonts[{index}] repeats a file"));
            }
            if other.family.to_lowercase() == font.family.to_lowercase()
                && weights[0] <= theirs[1]
                && theirs[0] <= weights[1]
            {
                return Some(format!(
                    "document.fonts[{index}] has a weight of \"{}\" that another file has",
                    font.family
                ));
            }
        }
    }
    None
}

/// Whether a property value names a project face: the font itself or a whole text body.
fn names_face(value: &Value) -> bool {
    value
        .as_str()
        .or_else(|| value.get("font_id").and_then(Value::as_str))
        .is_some_and(|id| id.starts_with(PROJECT_FACE_PREFIX))
}

/// The tests of `fonts.project.1` for the table of added features: the list of the project, a layer,
/// and what a component holds apart from its layers.
#[must_use]
pub fn document_has_fonts(document: &Document) -> bool {
    !document.fonts.is_empty()
}

#[must_use]
pub fn node_names_project_face(node: &Node) -> bool {
    node.text
        .as_ref()
        .is_some_and(|body| body.font_id.starts_with(PROJECT_FACE_PREFIX))
        || node.overrides.values().any(names_face)
}

#[must_use]
pub fn component_names_project_face(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| variant.properties.values().any(names_face))
        || component
            .properties
            .iter()
            .flatten()
            .any(|property| names_face(&property.default))
}

/// The reference a value in a theme or a mode makes, if it is one.
fn referred(entry: &Value) -> Option<Id> {
    Id::parse(entry.get("alias")?.as_str()?).ok()
}

/// The values a token has in the two themes, as they are written.
fn themed(modes: Option<&crate::tokens::TokenModes>) -> Vec<Value> {
    modes
        .and_then(|modes| serde_json::to_value(modes).ok())
        .and_then(|modes| Some(modes.as_object()?.values().cloned().collect()))
        .unwrap_or_default()
}

/// The token `id` and every token it refers to, by itself, in a theme or in a mode of its collection.
fn reachable<'a>(id: &Id, tokens: &'a [Token]) -> Vec<&'a Token> {
    let mut found: Vec<&Token> = Vec::new();
    let mut next = vec![id.clone()];
    while let Some(at) = next.pop() {
        if found.iter().any(|token| token.id == at) {
            continue;
        }
        let Some(token) = tokens.iter().find(|token| token.id == at) else {
            continue;
        };
        found.push(token);
        next.extend(token.alias.clone());
        next.extend(themed(token.modes.as_ref()).iter().filter_map(referred));
        for entry in token.mode_values.values() {
            next.extend(entry.alias.clone());
            next.extend(themed(entry.modes.as_ref()).iter().filter_map(referred));
        }
    }
    found
}

/// What a token holds of its own: in either theme, and in every mode of its collection.
fn values_of(token: &Token) -> Vec<Value> {
    let mut values = Vec::new();
    if token.alias.is_none() {
        values.push(token.value.clone());
    }
    values.extend(themed(token.modes.as_ref()));
    for entry in token.mode_values.values() {
        if entry.alias.is_none() {
            values.extend(entry.value.clone());
        }
        values.extend(themed(entry.modes.as_ref()));
    }
    values
}

/// Every mode the variables of the face of `layer` have a value in, one for each of their collections.
fn mode_choices(layer: &Node, tokens: &[Token]) -> Vec<crate::modes::ModeMap> {
    let mut modes: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> =
        std::collections::BTreeMap::new();
    let bindings = layer.token_bindings.as_ref();
    let bound = bindings
        .into_iter()
        .flat_map(|bindings| [&bindings.font_family, &bindings.font_weight])
        .flatten();
    for token in bound.flat_map(|id| reachable(id, tokens)) {
        if let Some(collection) = &token.collection {
            modes
                .entry(collection.as_str().to_string())
                .or_default()
                .extend(token.mode_values.keys().cloned());
        }
    }
    modes.into_iter().fold(
        vec![crate::modes::ModeMap::new()],
        |choices, (collection, of)| {
            choices
                .into_iter()
                .flat_map(|choice| {
                    let mut all = vec![choice.clone()];
                    all.extend(of.iter().map(|mode| {
                        let mut choice = choice.clone();
                        choice.insert(collection.clone(), mode.clone());
                        choice
                    }));
                    all
                })
                .collect()
        },
    )
}

/// The family and weight the text style of a layer gives, in every mode; `[None]` when it has none.
fn layer_styles(node: &Node, tokens: &[Token]) -> Vec<Option<(String, u16)>> {
    let style = |value: &Value| {
        let family = value.get("font_family")?.as_str()?;
        let weight = u16::try_from(value.get("font_weight")?.as_u64()?).ok()?;
        Some((family.to_string(), weight))
    };
    if let Some(local) = node.overrides.get("typography").and_then(style) {
        return vec![Some(local)];
    }
    let bound = node
        .overrides
        .get("token_bindings.typography")
        .and_then(|bound| bound.get("token_id")?.as_str())
        .and_then(|raw| Id::parse(raw).ok())
        .or_else(|| node.token_bindings.as_ref()?.typography.clone());
    let styles: Vec<_> = bound
        .map_or_else(Vec::new, |id| reachable(&id, tokens))
        .into_iter()
        .flat_map(values_of)
        .filter_map(|value| style(&value))
        .map(Some)
        .collect();
    if styles.is_empty() {
        vec![None]
    } else {
        styles
    }
}

/// The ranges of every text body inside `value`: what an override or a property writes.
fn written_ranges(value: &Value, out: &mut Vec<StyledRange>) {
    match value {
        Value::Array(values) => values.iter().for_each(|value| written_ranges(value, out)),
        Value::Object(map) => {
            if let (Some(characters), Some(runs)) = (
                map.get("characters").and_then(Value::as_str),
                map.get("runs"),
            ) && let Ok(runs) = parse_runs(runs, characters)
            {
                out.extend(runs);
            }
            map.values().for_each(|value| written_ranges(value, out));
        }
        _ => {}
    }
}

/// Whether a range is drawn with the file `sha256`. A range names a family, a weight or an italic, so it is read
/// against the text of its layer. A range that an override or a property writes lies in no layer of its own and is
/// read against every layer seen. `own` also reads the ranges of the layers themselves.
fn ranges_use(
    document: &Document,
    sha256: &str,
    layers: &[Node],
    written: &[Value],
    own: bool,
) -> bool {
    let fonts = &document.fonts;
    let drawn = |run: &StyledRange, base: &BaseFace| {
        run_face(&run.style, base, fonts)
            .face
            .and_then(|id| parse_project_face(&id).map(|(of, _)| of == sha256))
            .unwrap_or(false)
    };
    let mut bases = vec![base_face("", None, fonts)];
    let mut loose = Vec::new();
    for node in layers {
        node.overrides
            .values()
            .for_each(|value| written_ranges(value, &mut loose));
        let Some(body) = &node.text else { continue };
        for style in layer_styles(node, &document.tokens) {
            let typography = style
                .as_ref()
                .map(|(family, weight)| (family.as_str(), *weight));
            let base = base_face(&body.font_id, typography, fonts);
            if own && body.runs.iter().any(|run| drawn(run, &base)) {
                return true;
            }
            bases.push(base);
        }
    }
    for value in written {
        written_ranges(value, &mut loose);
    }
    loose
        .iter()
        .any(|run| bases.iter().any(|base| drawn(run, base)))
}

/// The bindings of a face among `entries`, also behind the path of a layer of a component:
/// `label.token_bindings.font_family`. One group for each layer they are set on.
fn face_bindings<'a>(
    entries: impl IntoIterator<Item = (&'a String, &'a Value)>,
    out: &mut Vec<Vec<(TokenBindingProperty, Id)>>,
) {
    let mut groups: BTreeMap<&str, Vec<_>> = BTreeMap::new();
    for (key, value) in entries {
        for (property, suffix) in [
            (
                TokenBindingProperty::FontFamily,
                "token_bindings.font_family",
            ),
            (
                TokenBindingProperty::FontWeight,
                "token_bindings.font_weight",
            ),
        ] {
            let Some(path) = key.strip_suffix(suffix) else {
                continue;
            };
            if (path.is_empty() || path.ends_with(['.', '/']))
                && let Some(id) = value
                    .get("token_id")
                    .and_then(Value::as_str)
                    .and_then(|raw| Id::parse(raw).ok())
            {
                groups.entry(path).or_default().push((property, id));
            }
        }
    }
    out.extend(groups.into_values());
}

/// The bindings of a face that something inside `value` writes: a variant of a component.
fn written_face_bindings(value: &Value, out: &mut Vec<Vec<(TokenBindingProperty, Id)>>) {
    match value {
        Value::Array(values) => values
            .iter()
            .for_each(|value| written_face_bindings(value, out)),
        Value::Object(map) => {
            face_bindings(map, out);
            map.values()
                .for_each(|value| written_face_bindings(value, out));
        }
        _ => {}
    }
}

/// Whether a family or a weight from a variable draws the file `sha256` in either theme: of `layers`, and of
/// what an instance or a variant there sets on a layer. Such a setting lies in no layer of its own and is read
/// against every text of `layers` and of `under`.
fn bound_use(
    document: &Document,
    sha256: &str,
    layers: &[Node],
    written: &[Value],
    under: &[&Node],
) -> bool {
    let mut set = Vec::new();
    for node in layers {
        face_bindings(&node.overrides, &mut set);
    }
    for value in written {
        written_face_bindings(value, &mut set);
    }
    let mut candidates: Vec<Node> = layers
        .iter()
        .filter(|node| {
            node.token_bindings.as_ref().is_some_and(|bindings| {
                bindings.font_family.is_some() || bindings.font_weight.is_some()
            })
        })
        .cloned()
        .collect();
    for group in &set {
        for layer in layers.iter().chain(under.iter().copied()) {
            let mut candidate = layer.clone();
            candidate.overrides.clear();
            let bindings = candidate.token_bindings.get_or_insert_default();
            for (property, id) in group {
                bindings.set(*property, Some(id.clone()));
            }
            candidates.push(candidate);
        }
    }
    [ArtworkTheme::Light, ArtworkTheme::Dark]
        .into_iter()
        .any(|theme| {
            let mut caches: std::collections::BTreeMap<crate::modes::ModeMap, ResolvedValues> =
                std::collections::BTreeMap::new();
            // The family and the weight may follow different collections: every mode of one with
            // every mode of the other.
            candidates.iter().any(|candidate| {
                mode_choices(candidate, &document.tokens)
                    .into_iter()
                    .any(|choice| {
                        let cache = caches.entry(choice.clone()).or_default();
                        let mut candidate = candidate.clone();
                        candidate.modes_in_force = Some(std::sync::Arc::new(choice));
                        bound_node(document, &candidate, theme, cache)
                            .text
                            .as_ref()
                            .and_then(|body| parse_project_face(&body.font_id))
                            .is_some_and(|(of, _)| of == sha256)
                    })
            })
        })
}

/// The layers of the component a layer is an instance of, in every version there is.
fn layers_under<'a>(document: &'a Document, node: &Node) -> Vec<&'a Node> {
    let released = document
        .library
        .iter()
        .flat_map(|library| &library.releases)
        .flat_map(|release| &release.components);
    document
        .components
        .iter()
        .chain(released)
        .filter(|component| node.component_ref.as_ref() == Some(&component.id))
        .flat_map(|component| &component.nodes)
        .collect()
}

/// What would stop being drawn as it is if the file were removed: names of layers and of text styles.
#[must_use]
pub fn font_uses(document: &Document, sha256: &str) -> Vec<String> {
    fn written<T: Serialize>(value: &T, sha256: &str) -> bool {
        serde_json::to_value(value).is_ok_and(|value| holds(&value, sha256))
    }
    fn holds(value: &Value, sha256: &str) -> bool {
        match value {
            Value::String(id) => parse_project_face(id).is_some_and(|(of, _)| of == sha256),
            Value::Array(values) => values.iter().any(|value| holds(value, sha256)),
            Value::Object(values) => values.values().any(|value| holds(value, sha256)),
            _ => false,
        }
    }
    let mut uses = Vec::new();
    let mut nodes = |nodes: &[Node]| {
        for node in nodes {
            if node
                .text
                .as_ref()
                .and_then(|body| parse_project_face(&body.font_id))
                .is_some_and(|(of, _)| of == sha256)
                || written(&node.overrides, sha256)
                || written(&node.width_overrides, sha256)
                || ranges_use(document, sha256, std::slice::from_ref(node), &[], true)
                || bound_use(
                    document,
                    sha256,
                    std::slice::from_ref(node),
                    &[],
                    &layers_under(document, node),
                )
            {
                uses.push(node.name.clone());
            }
        }
    };
    for page in &document.manifest.pages {
        nodes(&page.nodes);
    }
    let released = document
        .library
        .iter()
        .flat_map(|library| &library.releases);
    let components: Vec<&Component> = document
        .components
        .iter()
        .chain(released.flat_map(|release| &release.components))
        .collect();
    for component in &components {
        nodes(&component.nodes);
    }
    for component in components {
        // A variant or a property default names a face for the whole component.
        let declared = [
            serde_json::to_value(&component.variants).unwrap_or_default(),
            serde_json::to_value(&component.properties).unwrap_or_default(),
        ];
        if written(&component.variants, sha256)
            || written(&component.properties, sha256)
            || ranges_use(document, sha256, &component.nodes, &declared, false)
            || bound_use(
                document,
                sha256,
                &[],
                &declared,
                &component.nodes.iter().collect::<Vec<_>>(),
            )
        {
            uses.push(component.name.clone());
        }
    }
    for token in &document.tokens {
        if token.kind != crate::TokenKind::Typography {
            continue;
        }
        let mut values = vec![token.value.clone()];
        values.extend(themed(token.modes.as_ref()));
        for entry in token.mode_values.values() {
            if entry.alias.is_none() {
                values.extend(entry.value.clone());
            }
            values.extend(themed(entry.modes.as_ref()));
        }
        let drawn = values.iter().any(|value| {
            let family = value.get("font_family").and_then(Value::as_str);
            let weight = value
                .get("font_weight")
                .and_then(Value::as_u64)
                .and_then(|weight| u16::try_from(weight).ok());
            family
                .zip(weight)
                .and_then(|(family, weight)| project_face(&document.fonts, family, weight))
                .is_some_and(|id| parse_project_face(&id).is_some_and(|(of, _)| of == sha256))
        });
        if drawn {
            uses.push(token.name.clone());
        }
    }
    uses.dedup();
    uses
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font(sha256: &str, family: &str, weight: u16) -> ProjectFont {
        ProjectFont {
            sha256: sha256.repeat(32),
            family: family.to_string(),
            name: "box.ttf".to_string(),
            weight,
            weight_range: None,
            license: LICENSE_NOT_STATED.to_string(),
            source: FontSource::File,
        }
    }

    #[test]
    fn a_weight_is_one_to_four_digits_and_nothing_else() {
        let sha = "ab".repeat(32);
        let weight = |written: &str| {
            parse_project_face(&format!("font:{sha}@{written}")).map(|(_, weight)| weight)
        };
        assert_eq!(weight("400"), Some(400));
        assert_eq!(weight("0400"), Some(400));
        for refused in ["+400", "00400", "", " 400", "400 ", "-1", "0", "1001"] {
            assert_eq!(weight(refused), None, "{refused:?}");
        }
    }

    #[test]
    fn a_family_and_a_weight_name_the_nearest_face() {
        let mut flex = font("cc", "Box Flex", 400);
        flex.weight_range = Some([300, 800]);
        let fonts = [
            font("aa", "Box Sans", 400),
            font("bb", "Box Sans", 700),
            flex,
        ];
        let face = |family: &str, weight| {
            project_face(&fonts, family, weight)
                .and_then(|id| parse_project_face(&id).map(|(sha, w)| (sha[..2].to_string(), w)))
        };
        assert_eq!(face(" box sans ", 300), Some(("aa".into(), 400)));
        // Halfway the heavier one.
        assert_eq!(face("Box Sans", 550), Some(("bb".into(), 700)));
        assert_eq!(face("Box Flex", 650), Some(("cc".into(), 650)));
        assert_eq!(face("Box Flex", 100), Some(("cc".into(), 300)));
        assert_eq!(face("Inter", 400), None);
    }

    #[test]
    fn a_list_of_fonts_that_cannot_be_drawn_as_written_is_refused() {
        assert_eq!(project_fonts_error(&[font("aa", "Box Sans", 400)]), None);
        let refused = |change: fn(&mut ProjectFont), field: &str| {
            let mut bad = font("aa", "Box Sans", 400);
            change(&mut bad);
            let error = project_fonts_error(&[bad]).unwrap_or_default();
            assert!(error.contains(field), "{field}: {error}");
        };
        refused(|f| f.sha256 = "AA".repeat(32), "sha256");
        refused(|f| f.family = "Inter".to_string(), "family");
        refused(|f| f.family = "a\"; }".to_string(), "family");
        refused(|f| f.name = String::new(), "name");
        refused(|f| f.weight = 1001, "weight");
        refused(|f| f.weight_range = Some([500, 900]), "weight_range");
        refused(|f| f.license = "a\nb".to_string(), "license");
        refused(
            |f| {
                f.source = FontSource::GoogleFonts {
                    commit: "0".repeat(40),
                    path: "ofl/../x.ttf".to_string(),
                };
            },
            "source",
        );
        let twice = [font("aa", "Box Sans", 400), font("aa", "Box Two", 400)];
        assert!(project_fonts_error(&twice).unwrap().contains("repeats"));
        let same = [font("aa", "Box Sans", 400), font("bb", "box sans", 400)];
        assert!(project_fonts_error(&same).unwrap().contains("weight"));
        let many: Vec<ProjectFont> = (0..=MAX_PROJECT_FONTS)
            .map(|i| font(&format!("{i:02x}"), &format!("Box {i}"), 400))
            .collect();
        assert!(project_fonts_error(&many).unwrap().contains("more than"));
    }

    #[test]
    fn both_sources_are_read_and_written_as_they_came() {
        for source in [
            serde_json::json!({"kind": "file"}),
            serde_json::json!({"kind": "google_fonts", "commit": "0".repeat(40), "path": "ofl/box/Box.ttf"}),
        ] {
            let wire = serde_json::json!({
                "sha256": "aa".repeat(32), "family": "Box Sans", "name": "box.ttf", "weight": 400,
                "weight_range": [100, 900], "license": "not stated", "source": source
            });
            let font: ProjectFont = serde_json::from_value(wire.clone()).unwrap();
            assert_eq!(project_fonts_error(std::slice::from_ref(&font)), None);
            assert_eq!(serde_json::to_value(&font).unwrap(), wire);
        }
    }

    #[test]
    fn a_document_without_fonts_has_no_such_key_and_one_with_fonts_keeps_them() {
        let old = include_str!("../../adapter/fixtures/m1-04-rects.json");
        let mut document = crate::from_json(old).unwrap();
        assert!(!document_has_fonts(&document));
        let written = crate::to_json(&document).unwrap();
        assert!(!written.contains("\"fonts\""));
        document.fonts = vec![font("aa", "Box Sans", 400)];
        let read = crate::from_json(&crate::to_json(&document).unwrap()).unwrap();
        assert_eq!(read.fonts, document.fonts);
        assert!(crate::validate_strict(&read).is_ok());
        document.fonts[0].family = "Inter".to_string();
        assert!(crate::validate_strict(&document).is_err());
    }

    #[test]
    fn a_range_keeps_the_file_of_its_face_in_use() {
        let node = |id: &str, text: Value| {
            serde_json::json!({
                "id": id, "kind": "text", "name": id, "parent_id": null, "children": [], "visible": true,
                "locked": false, "geometry": {"x": 0, "y": 0, "width": 120, "height": 40, "rotation": 0},
                "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
                "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
                "text": text,
            })
        };
        let text = |font_id: String, runs: Value| serde_json::json!({"characters": "Ab", "font_size": 14, "font_id": font_id, "runs": runs});
        let inter = || "inter-regular-4.0".to_string();
        let own = format!("font:{}@400", "aa".repeat(32));
        let document = |nodes: Vec<Value>, components: Value| -> Document {
            let order: Vec<Value> = nodes.iter().map(|node| node["id"].clone()).collect();
            let mut document: Document = serde_json::from_value(serde_json::json!({
                "manifest": {
                    "format_version": 1, "document_id": "d", "project_id": "p", "title": "Fonts",
                    "created_at": "0", "updated_at": "0",
                    "pages": [{"id": "page", "name": "Main", "nodes": nodes, "ordered_root_ids": order}],
                    "active_branch": null, "revision": 1,
                },
                "tokens": [], "components": components,
            }))
            .expect("document");
            document.fonts = vec![
                font("aa", "Box Sans", 400),
                font("bb", "Box Sans", 700),
                font("cc", "Box Sans Italic", 400),
            ];
            document
        };
        let ranged = |runs: Value, font_id: String| {
            document(
                vec![node("title", text(font_id, runs))],
                serde_json::json!([]),
            )
        };
        let uses = |document: &Document, sha: &str| font_uses(document, &sha.repeat(32));

        let family = ranged(
            serde_json::json!([{"start": 0, "end": 1, "font_family": "Box Sans"}]),
            inter(),
        );
        assert_eq!(uses(&family, "aa"), ["title"]);
        assert_eq!(uses(&family, "bb"), Vec::<String>::new());
        let bold = ranged(
            serde_json::json!([{"start": 0, "end": 1, "font_weight": 700}]),
            own.clone(),
        );
        assert_eq!(uses(&bold, "bb"), ["title"]);
        let italic = ranged(
            serde_json::json!([{"start": 0, "end": 1, "italic": true}]),
            own,
        );
        assert_eq!(uses(&italic, "cc"), ["title"]);

        let badge = serde_json::json!([{
            "id": "badge", "name": "Badge", "root_node_id": "badge-text",
            "nodes": [node("badge-text", text(inter(), serde_json::json!([])))],
            "overrides_whitelist": [],
            "variants": [{"combination": {}, "properties": {"label":
                {"characters": "Ab", "runs": [{"start": 0, "end": 1, "font_family": "Box Sans"}]}}}],
        }]);
        assert_eq!(uses(&document(Vec::new(), badge), "aa"), ["Badge"]);
    }

    #[test]
    fn a_family_or_a_weight_from_a_variable_keeps_its_file_in_use() {
        let node = |id: &str, font_id: &str, extra: Value| {
            let mut node = serde_json::json!({
                "id": id, "kind": "text", "name": id, "parent_id": null, "children": [], "visible": true,
                "locked": false, "geometry": {"x": 0, "y": 0, "width": 120, "height": 40, "rotation": 0},
                "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
                "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
                "text": {"characters": "Ab", "font_size": 14, "font_id": font_id},
            });
            for (key, value) in extra.as_object().cloned().unwrap_or_default() {
                node[key] = value;
            }
            node
        };
        let tokens = serde_json::json!([
            {"id": "family", "name": "Family", "kind": "text", "value": "Inter", "alias": null, "modes": {"dark": "Box Sans"}},
            {"id": "bold", "name": "Bold", "kind": "number", "value": 700, "alias": null},
        ]);
        let inter = "inter-regular-4.0";
        let regular = format!("font:{}@400", "aa".repeat(32));
        let document = |nodes: Vec<Value>, components: Value| -> Document {
            let order: Vec<Value> = nodes.iter().map(|node| node["id"].clone()).collect();
            let mut document: Document = serde_json::from_value(serde_json::json!({
                "manifest": {
                    "format_version": 1, "document_id": "d", "project_id": "p", "title": "Fonts",
                    "created_at": "0", "updated_at": "0",
                    "pages": [{"id": "page", "name": "Main", "nodes": nodes, "ordered_root_ids": order}],
                    "active_branch": null, "revision": 1,
                },
                "tokens": tokens, "components": components,
            }))
            .expect("document");
            document.fonts = vec![font("aa", "Box Sans", 400), font("bb", "Box Sans", 700)];
            document
        };
        let uses = |document: &Document, sha: &str| font_uses(document, &sha.repeat(32));

        let family = node(
            "title",
            inter,
            serde_json::json!({"token_bindings": {"font_family": "family"}}),
        );
        assert_eq!(
            uses(&document(vec![family], serde_json::json!([])), "aa"),
            ["title"]
        );
        let weight = node(
            "title",
            &regular,
            serde_json::json!({"token_bindings": {"font_weight": "bold"}}),
        );
        assert_eq!(
            uses(&document(vec![weight], serde_json::json!([])), "bb"),
            ["title"]
        );

        // An instance sets the weight of a layer of its component.
        let chip = serde_json::json!([{
            "id": "chip", "name": "Chip", "root_node_id": "label",
            "nodes": [node("label", &regular, serde_json::json!({}))], "overrides_whitelist": [],
        }]);
        let instance = node(
            "use",
            inter,
            serde_json::json!({
                "kind": "instance", "text": null, "component_ref": "chip",
                "overrides": {"label.token_bindings.font_weight": {"token_id": "bold"}},
            }),
        );
        assert_eq!(uses(&document(vec![instance], chip), "bb"), ["use"]);
    }
}
