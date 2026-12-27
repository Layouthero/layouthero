//! V5-F05 (0.3.1): what the native core answers for collections, descriptions and scopes.

use lh_core::{export_tokens_to_dtcg, from_json, import_tokens_from_dtcg, to_json, validate};

const DOCUMENT: &str = r##"{"manifest":{"format_version":1,"document_id":"doc","project_id":"proj","title":"t",
"created_at":"0","updated_at":"0","pages":[{"id":"page-1","name":"Page 1","nodes":[],"ordered_root_ids":[]}],
"active_branch":null,"revision":1,"required_features":["tokens.library.1"]},
"tokens":[{"id":"b","name":"space.big","kind":"spacing","value":32,"alias":null,"collection":"sizes","scopes":["spacing"]},
{"id":"a","name":"space.small","kind":"spacing","value":8,"alias":null,"description":"The least room"}],
"components":[],
"token_collections":[{"id":"sizes","name":"Sizes","description":"Every gap"},{"id":"later","name":"Later"}]}"##;

#[test]
fn a_document_with_a_library_reads_writes_and_is_checked() {
    let document = from_json(DOCUMENT).expect("reads");
    let written = to_json(&document).expect("writes");
    let again = from_json(&written).expect("reads its own file");
    assert_eq!(again, document);
    assert!(written.contains("tokens.library.1"));
    validate(&document).expect("holds");

    let unfit = DOCUMENT.replace(r#""scopes":["spacing"]"#, r#""scopes":["fill"]"#);
    let message = validate(&from_json(&unfit).expect("reads"))
        .expect_err("refused")
        .to_string();
    assert!(message.contains("no scope 'fill'"), "{message}");
    let lost = DOCUMENT.replace(r#""collection":"sizes""#, r#""collection":"gone""#);
    assert!(validate(&from_json(&lost).expect("reads")).is_err());
}

#[test]
fn the_exchange_keeps_collections_descriptions_and_scopes() {
    let document = from_json(DOCUMENT).expect("reads");
    let exported = export_tokens_to_dtcg(&document, None);
    let imported = import_tokens_from_dtcg(&exported.dtcg);
    assert!(imported.errors.is_empty(), "{:?}", imported.errors);
    assert_eq!(imported.collections, document.token_collections);
    let by_id = |id: &str| {
        imported
            .tokens
            .iter()
            .find(|token| token.id.as_str() == id)
            .expect("imported")
    };
    assert_eq!(by_id("b").collection, document.tokens[0].collection);
    assert_eq!(by_id("b").scopes, document.tokens[0].scopes);
    assert_eq!(by_id("a").description, document.tokens[1].description);
}
