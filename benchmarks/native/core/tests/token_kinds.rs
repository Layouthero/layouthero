//! V5-F05 (0.3.1): the values of tokens for shadows and for one property of a text, as
//! `tokenKinds031.test.ts` and `tokenLibraryExchange.test.ts` say for the web core.

use lh_core::{
    ArtworkTheme, TokenKind, export_tokens_to_dtcg, from_json, import_tokens_from_dtcg,
    parse_typed_token_value, resolve_node_typography, to_json,
};
use serde_json::{Value, json};

fn shadow() -> Value {
    json!({"kind": "outer", "offset_x": 0, "offset_y": 4, "blur": 12, "spread": 0,
        "color": {"r": 0, "g": 0, "b": 0, "a": 64}})
}

fn with(mut base: Value, key: &str, value: Value) -> Value {
    base[key] = value;
    base
}

#[test]
fn takes_and_refuses_the_same_values_as_the_web_core() {
    let cases = [
        (TokenKind::Shadow, json!([shadow()]), true),
        (TokenKind::Shadow, json!([]), true),
        (
            TokenKind::Shadow,
            json!([with(shadow(), "blur", json!(-1))]),
            false,
        ),
        (
            TokenKind::Shadow,
            json!([with(shadow(), "kind", json!("drop"))]),
            false,
        ),
        (
            TokenKind::Shadow,
            json!([with(shadow(), "color", json!("red"))]),
            false,
        ),
        (TokenKind::Shadow, shadow(), false),
        (TokenKind::FontFamily, json!("Inter"), true),
        (TokenKind::FontFamily, json!("  "), false),
        (TokenKind::FontWeight, json!(1), true),
        (TokenKind::FontWeight, json!(1000), true),
        (TokenKind::FontWeight, json!(0), false),
        (TokenKind::FontWeight, json!(450.5), false),
        (TokenKind::TextCase, json!("title"), true),
        (TokenKind::TextCase, json!("none"), true),
        (TokenKind::TextCase, json!("caps"), false),
    ];
    for (kind, value, fits) in cases {
        let got = parse_typed_token_value(kind, &value);
        assert_eq!(got.is_ok(), fits, "{} {value}: {got:?}", kind.as_str());
    }
}

fn document(tokens: &Value) -> lh_core::Document {
    let file = json!({
        "manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0",
            "pages": [{"id": "page-1", "name": "Page 1", "nodes": [], "ordered_root_ids": []}],
            "active_branch": null, "revision": 1},
        "tokens": tokens,
        "components": [],
    });
    from_json(&file.to_string()).expect("reads")
}

fn kinds() -> Value {
    let token = |id: &str, kind: &str, value: Value| json!({"id": id, "name": id, "kind": kind, "value": value, "alias": null});
    json!([
        token(
            "lift",
            "shadow",
            json!([shadow(), with(shadow(), "kind", json!("inner"))])
        ),
        token("flat", "shadow", json!([])),
        token("face", "font_family", json!("Inter")),
        token("strong", "font_weight", json!(700)),
        token("caps", "text_case", json!("upper")),
    ])
}

#[test]
fn a_document_names_the_new_kinds() {
    let written = to_json(&document(&kinds())).expect("writes");
    assert!(written.contains("tokens.types.2"), "{written}");
}

#[test]
fn the_exchange_brings_the_new_kinds_back() {
    let document = document(&kinds());
    let exported = export_tokens_to_dtcg(&document, None);
    let codes: Vec<&str> = exported.warnings.iter().map(|w| w.code.as_str()).collect();
    assert_eq!(codes, ["NONSTANDARD_DTCG_TYPE"]);
    let imported = import_tokens_from_dtcg(&exported.dtcg);
    assert!(imported.errors.is_empty(), "{:?}", imported.errors);
    assert!(imported.warnings.is_empty(), "{:?}", imported.warnings);
    for token in &document.tokens {
        let back = imported
            .tokens
            .iter()
            .find(|candidate| candidate.id == token.id)
            .expect("imported");
        assert_eq!(back.kind, token.kind);
        let typed = |value: &Value| parse_typed_token_value(token.kind, value).expect("holds");
        assert_eq!(typed(&back.value), typed(&token.value), "{}", token.name);
    }
}

#[test]
fn reads_the_shadow_and_the_family_of_another_file() {
    let imported = import_tokens_from_dtcg(&json!({
        "lift": {"$type": "shadow",
            "$value": {"color": "#00000040", "offsetX": "-1px", "offsetY": "0.25rem", "blur": "12px"}},
        "face": {"$type": "fontFamily", "$value": ["Inter", "sans-serif"]},
    }));
    assert!(imported.errors.is_empty(), "{:?}", imported.errors);
    let value = |name: &str| {
        let token = imported
            .tokens
            .iter()
            .find(|token| token.name == name)
            .expect("imported");
        parse_typed_token_value(token.kind, &token.value)
            .expect("holds")
            .to_json_value()
    };
    let read = json!([{"kind": "outer", "offset_x": -1, "offset_y": 4, "blur": 12, "spread": 0,
        "color": {"r": 0, "g": 0, "b": 0, "a": 64}}]);
    assert_eq!(value("lift"), read);
    assert_eq!(value("face"), json!("Inter"));
}

#[test]
fn the_typeface_and_weight_stand_over_a_text_style() {
    let file = json!({
        "manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0",
            "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["label"], "nodes": [
                {"id": "label", "kind": "text", "name": "label", "parent_id": null, "children": [],
                "visible": true, "locked": false,
                "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
                "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
                "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}, "asset_ref": null,
                "component_ref": null, "overrides": {}, "semantic_role": null,
                "text": {"characters": "Words", "font_size": 16, "font_id": "inter-regular-4.0"},
                "token_bindings": {"typography": "body", "font_family": "face", "font_weight": "strong"}}
            ]}],
            "active_branch": null, "revision": 1},
        "tokens": [
            {"id": "body", "name": "body", "kind": "typography", "alias": null, "value":
                {"font_family": "Noto Sans Hebrew", "font_size": 20, "font_weight": 400, "line_height": 24}},
            {"id": "face", "name": "face", "kind": "font_family", "alias": null, "value": "Inter"},
            {"id": "strong", "name": "strong", "kind": "font_weight", "alias": null, "value": 700},
        ],
        "components": [],
    });
    let document = from_json(&file.to_string()).expect("reads");
    let node = &document.manifest.pages[0].nodes[0];
    let style = resolve_node_typography(&document, node, ArtworkTheme::Light).expect("a style");
    assert_eq!(
        (style.font_family.as_str(), style.font_weight),
        ("Inter", 700)
    );
}

/// The file of `tokenItems031.test.ts`: both cores refuse these surfaces.
const REFUSED: &str =
    include_str!("../../../../packages/core/src/__fixtures__/item-token-refused.json");

#[test]
fn refuses_a_null_reference_of_an_item_as_the_web_core() {
    let cases: Value = serde_json::from_str(REFUSED).expect("cases");
    for surface in cases["surfaces"].as_array().expect("surfaces") {
        let file = json!({
            "manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj",
                "title": "t", "created_at": "0", "updated_at": "0",
                "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["box"],
                    "nodes": [{"id": "box", "kind": "rect", "name": "box", "parent_id": null,
                        "children": [], "visible": true, "locked": false,
                        "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
                        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0],
                        "max": [10000, 10000],
                        "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}},
                        "asset_ref": null, "component_ref": null, "overrides": {},
                        "semantic_role": null, "surface": surface}]}],
                "active_branch": null, "revision": 1},
            "tokens": [{"id": "ink", "name": "ink", "kind": "color", "alias": null,
                "value": {"r": 0, "g": 0, "b": 0, "a": 255}}],
            "components": [],
        });
        assert!(from_json(&file.to_string()).is_err(), "{surface}");
    }
}
