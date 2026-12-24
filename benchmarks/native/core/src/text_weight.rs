//! Weights of the bundled Inter face (`text.weight.1`).
//!
//! A weight is a face of its own: the layer names it in `text.font_id`, so the format has no new
//! key and `format_version` stays 1. A build without the faces would leave the text out of the
//! picture, so a document that names one declares the feature. Mirrors `textWeight.ts`.

use serde_json::Value;
use std::collections::BTreeMap;

use crate::{Document, Node, PINNED_FONT_ID};

pub const TEXT_WEIGHT_FEATURE: &str = "text.weight.1";
pub const INTER_MEDIUM_FONT_ID: &str = "inter-medium-4.0";
pub const INTER_SEMIBOLD_FONT_ID: &str = "inter-semibold-4.0";
pub const INTER_BOLD_FONT_ID: &str = "inter-bold-4.0";

/// Bundled faces of Inter with their weight, from the lightest.
pub const INTER_FACES: &[(&str, u16)] = &[
    (PINNED_FONT_ID, 400),
    (INTER_MEDIUM_FONT_ID, 500),
    (INTER_SEMIBOLD_FONT_ID, 600),
    (INTER_BOLD_FONT_ID, 700),
];

/// Whether `font` names Inter: the family, or one of its bundled faces.
#[must_use]
pub fn is_inter(font: &str) -> bool {
    let font = font.trim();
    font.eq_ignore_ascii_case("inter")
        || INTER_FACES
            .iter()
            .any(|(id, _)| font.eq_ignore_ascii_case(id))
}

/// The bundled face of Inter nearest to `weight`; halfway takes the heavier one.
#[must_use]
pub fn inter_face(weight: u16) -> &'static str {
    match weight {
        0..450 => PINNED_FONT_ID,
        450..550 => INTER_MEDIUM_FONT_ID,
        550..650 => INTER_SEMIBOLD_FONT_ID,
        _ => INTER_BOLD_FONT_ID,
    }
}

fn is_weight_face(font_id: &str) -> bool {
    font_id != PINNED_FONT_ID && INTER_FACES.iter().any(|(id, _)| *id == font_id)
}

/// A property value that names a weight: the font itself or a whole text body.
fn names_weight(value: &Value) -> bool {
    value
        .as_str()
        .or_else(|| value.get("font_id").and_then(Value::as_str))
        .is_some_and(is_weight_face)
}

fn is_used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties.values().any(names_weight)
}

/// Whether `document` needs a build with [`TEXT_WEIGHT_FEATURE`].
#[must_use]
pub fn uses_text_weight(document: &Document) -> bool {
    let in_node = |node: &Node| {
        node.text
            .as_ref()
            .is_some_and(|body| is_weight_face(&body.font_id))
            || is_used_in_properties(&node.overrides)
    };
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .any(in_node)
        || document.components.iter().any(|component| {
            component.nodes.iter().any(in_node)
                || component
                    .variants
                    .iter()
                    .flatten()
                    .any(|variant| is_used_in_properties(&variant.properties))
                || component
                    .properties
                    .iter()
                    .flatten()
                    .any(|property| names_weight(&property.default))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SUPPORTED_FORMAT_FEATURES, from_json, to_json, validate_strict};
    use serde_json::json;

    fn document(font_id: &str) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = &mut doc["manifest"]["pages"][0]["nodes"][0];
        node["kind"] = json!("text");
        node["text"] = json!({"characters": "O", "font_size": 16.0, "font_id": font_id});
        doc
    }

    fn written(doc: &Value) -> Value {
        let document = from_json(&doc.to_string()).unwrap();
        validate_strict(&document).unwrap();
        serde_json::from_str(&to_json(&document).unwrap()).unwrap()
    }

    #[test]
    fn the_nearest_face_is_taken() {
        let faces: Vec<_> = [
            1, 300, 400, 449, 450, 500, 549, 550, 600, 650, 700, 900, 1000,
        ]
        .into_iter()
        .map(inter_face)
        .collect();
        assert_eq!(faces[..4], [PINNED_FONT_ID; 4]);
        assert_eq!(faces[4..7], [INTER_MEDIUM_FONT_ID; 3]);
        assert_eq!(faces[7..9], [INTER_SEMIBOLD_FONT_ID; 2]);
        assert_eq!(faces[9..], [INTER_BOLD_FONT_ID; 4]);
        assert!(is_inter(" Inter ") && is_inter(INTER_BOLD_FONT_ID) && !is_inter("Georgia"));
    }

    #[test]
    fn only_a_document_with_a_weight_declares_the_feature() {
        assert!(SUPPORTED_FORMAT_FEATURES.contains(&TEXT_WEIGHT_FEATURE));
        let regular = written(&document(PINNED_FONT_ID));
        assert!(regular["manifest"].get("required_features").is_none());
        let bold = written(&document(INTER_BOLD_FONT_ID));
        assert_eq!(
            bold["manifest"]["required_features"],
            json!([TEXT_WEIGHT_FEATURE])
        );
        // What was written opens again and is written the same.
        assert_eq!(written(&bold), bold);
        // The declaration is derived: it goes with the last weight.
        let mut back = bold;
        back["manifest"]["pages"][0]["nodes"][0]["text"]["font_id"] = json!(PINNED_FONT_ID);
        assert!(
            written(&back)["manifest"]
                .get("required_features")
                .is_none()
        );
    }

    #[test]
    fn an_override_and_a_whole_text_body_count_too() {
        for value in [
            json!(INTER_MEDIUM_FONT_ID),
            json!({"characters": "O", "font_size": 16.0, "font_id": INTER_MEDIUM_FONT_ID}),
        ] {
            assert!(names_weight(&value), "{value}");
        }
        for value in [
            json!(PINNED_FONT_ID),
            json!("Inter Medium"),
            json!(500),
            json!(null),
        ] {
            assert!(!names_weight(&value), "{value}");
        }
    }
}
