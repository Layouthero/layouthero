//! Fonts kept in the project (`fonts.project.1`). Mirrors `projectFonts.ts`.
//!
//! `Document.fonts` lists the files; the bytes are assets of the project under the same SHA-256.
//! A layer names a face as `font:<sha256>@<weight>` in `text.font_id`; a text style names a family
//! and a weight. `format_version` stays 1 and the key is omitted when there are no fonts.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Component, Document, Node, is_inter};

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
        if written(&component.variants, sha256) || written(&component.properties, sha256) {
            uses.push(component.name.clone());
        }
    }
    for token in &document.tokens {
        if token.kind != crate::TokenKind::Typography {
            continue;
        }
        let modes = serde_json::to_value(&token.modes).unwrap_or_default();
        let values = std::iter::once(&token.value).chain(
            modes
                .as_object()
                .into_iter()
                .flat_map(serde_json::Map::values),
        );
        let drawn = values.into_iter().any(|value| {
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
}
