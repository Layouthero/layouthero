//! `document.script_fonts.cjk`, `text.language` and `text.cjk.1`. The cases are shared with
//! `packages/core/src/cjkFormat.test.ts`, so both cores say the same.

use lh_core::{Document, from_json, to_json, validate};
use serde_json::Value;

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/v41-cjk-format/cases.json");

fn cases(list: &str) -> (Value, Vec<Value>) {
    let cases: Value = serde_json::from_str(CASES).expect("cases");
    (
        cases["document"].clone(),
        cases[list].as_array().expect("list").clone(),
    )
}

fn open(document: &Value) -> Result<Document, String> {
    let document = from_json(&document.to_string()).map_err(|err| err.to_string())?;
    validate(&document).map_err(|err| err.to_string())?;
    Ok(document)
}

#[test]
fn the_shared_documents() {
    let (base, list) = cases("documents");
    for case in list {
        let name = case["name"].as_str().unwrap();
        let mut document = base.clone();
        if !case["script_fonts"].is_null() {
            document["script_fonts"] = case["script_fonts"].clone();
        }
        if !case["component"].is_null() {
            document["components"] = serde_json::json!([case["component"]]);
        }
        let label = &mut document["manifest"]["pages"][0]["nodes"][1];
        for (field, target) in [("text", "text"), ("overrides", "overrides")] {
            for (key, value) in case[field].as_object().into_iter().flatten() {
                label[target][key] = value.clone();
            }
        }
        let opened = open(&document);
        if let Some(error) = case["error"].as_str() {
            let said = opened.expect_err(name);
            assert!(said.contains(error), "{name}: {said}");
            continue;
        }
        if case["refused"].as_bool() == Some(true) {
            assert!(opened.is_err(), "{name}");
            continue;
        }
        let written = to_json(&opened.expect(name)).expect("write");
        let back: Value = serde_json::from_str(&written).expect("json");
        let mut features: Vec<&str> = back["manifest"]["required_features"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|name| name.starts_with("text.emoji.") || name.starts_with("text.cjk."))
            .collect();
        features.sort_unstable();
        let mut wanted: Vec<&str> = case["features"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        wanted.sort_unstable();
        assert_eq!(features, wanted, "{name}");
        let label = &back["manifest"]["pages"][0]["nodes"][1];
        for (key, value) in case["text"].as_object().into_iter().flatten() {
            assert_eq!(&label["text"][key], value, "{name}");
        }
        assert_eq!(back.get("script_fonts"), case.get("script_fonts"), "{name}");
        assert_eq!(
            to_json(&from_json(&written).unwrap()).unwrap(),
            written,
            "{name}"
        );
    }
}

#[test]
fn the_shared_choice_of_a_face() {
    let cases: Value = serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/v41-cjk-format/faces.json"
    ))
    .expect("cases");
    for case in cases["faces"].as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        let language = |key: &str| case[key].as_str().and_then(lh_core::TextLanguage::from_tag);
        assert_eq!(
            lh_core::needs_cjk_font(text),
            case["needs"].as_bool().unwrap(),
            "{text}"
        );
        let chosen =
            lh_core::cjk_language_of(text, language("layer"), language("document").unwrap());
        assert_eq!(Some(chosen), language("language"), "{text}");
    }
    for case in cases["weights"].as_array().unwrap() {
        let weight = u16::try_from(case[0].as_u64().unwrap()).unwrap();
        assert_eq!(u64::from(lh_core::cjk_weight(weight)), case[1], "{weight}");
    }
}
