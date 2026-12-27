//! V5-F05 (0.3.2): both cores read, refuse, show and change saved styles the same way; see `stylesParity.test.ts`.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::{
    ArtworkTheme, Document, ValidationError, from_json, to_json, validate,
    variables::with_bound_values,
};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/styles-parity.json");

fn file() -> Value {
    serde_json::from_str(FILE).expect("fixture")
}

fn code(error: &CommandError) -> &'static str {
    match error {
        CommandError::Validation(ValidationError::StyleInUse(..)) => "STYLE_IN_USE",
        CommandError::Validation(ValidationError::TokenInUse(..)) => "TOKEN_IN_USE",
        CommandError::Validation(_) => "VALIDATION",
        _ => "OTHER",
    }
}

/// The fixture writes `{"kind": …, fields}` as the web does; the native enum is keyed by the name.
fn operations(listed: &Value) -> Vec<Operation> {
    listed
        .as_array()
        .expect("operations")
        .iter()
        .map(|operation| {
            let mut fields = operation.as_object().expect("an operation").clone();
            let kind = fields.remove("kind").expect("kind");
            let tagged = json!({ kind.as_str().expect("kind"): fields });
            serde_json::from_value(tagged).unwrap_or_else(|error| panic!("{operation}: {error}"))
        })
        .collect()
}

/// The web writes whole numbers without a fraction.
fn plain(value: Value) -> Value {
    match value {
        Value::Number(number) => match number.as_f64() {
            #[allow(clippy::cast_possible_truncation)]
            Some(float) if float.fract() == 0.0 => Value::from(float as i64),
            _ => Value::Number(number),
        },
        Value::Array(list) => Value::Array(list.into_iter().map(plain).collect()),
        Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, plain(v))).collect()),
        other => other,
    }
}

fn written(document: &Document) -> Value {
    plain(serde_json::from_str(&to_json(document).expect("writes")).expect("json"))
}

fn layers(document: &Document) -> Value {
    let written = written(document);
    let nodes = written["manifest"]["pages"][0]["nodes"]
        .as_array()
        .expect("nodes");
    Value::Object(
        nodes
            .iter()
            .map(|node| {
                let id = node["id"].as_str().expect("id").to_string();
                let look = json!([
                    node["paint"],
                    node["surface"],
                    node["fill_color_opacity"],
                    node["style"],
                    node["effect_style"]
                ]);
                (id, look)
            })
            .collect(),
    )
}

fn changed(set: &Value) -> String {
    let mut document = file()["document"].clone();
    for change in set.as_array().expect("changes") {
        let mut at = &mut document;
        for key in change[0].as_array().expect("a path") {
            at = match key.as_str() {
                Some(name) => at
                    .as_object_mut()
                    .expect("an object")
                    .entry(name)
                    .or_insert(Value::Null),
                None => &mut at[usize::try_from(key.as_u64().expect("an index")).expect("small")],
            };
        }
        *at = change[1].clone();
    }
    document.to_string()
}

#[test]
fn the_styles_are_read_and_written_back() {
    let document = from_json(&file()["document"].to_string()).expect("reads");
    validate(&document).expect("holds");
    let again = from_json(&to_json(&document).expect("writes")).expect("reads its own file");
    assert_eq!(again, document);
}

#[test]
fn the_others_are_refused() {
    for case in file()["refused"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let said = case["said"].as_str().expect("said").to_lowercase();
        let refused = from_json(&changed(&case["set"])).and_then(|document| validate(&document));
        let message = refused.expect_err(why).to_string().to_lowercase();
        assert!(message.contains(&said), "{why}: {message}");
    }
}

#[test]
fn layers_look_as_the_fixture_says() {
    let file = file();
    let document = from_json(&file["document"].to_string()).expect("reads");
    for case in file["looks"].as_array().expect("cases") {
        let theme = match case["theme"].as_str().expect("theme") {
            "dark" => ArtworkTheme::Dark,
            _ => ArtworkTheme::Light,
        };
        let mut seen = document.clone();
        seen.manifest.artwork_theme = Some(theme);
        let got = layers(&with_bound_values(&seen));
        for (id, look) in case["layers"].as_object().expect("layers") {
            assert_eq!(&got[id], look, "{id} {theme:?}");
        }
    }
}

#[test]
fn an_instance_shows_the_style_put_on_it_over_the_components() {
    let file = file();
    let instances = &file["instances"];
    let mut raw = file["document"].clone();
    let push =
        |list: &mut Value, item: &Value| list.as_array_mut().expect("list").push(item.clone());
    push(&mut raw["components"], &instances["component"]);
    push(&mut raw["styles"], &instances["style"]);
    let page = &mut raw["manifest"]["pages"][0];
    for node in instances["nodes"].as_array().expect("nodes") {
        push(&mut page["nodes"], node);
        push(&mut page["ordered_root_ids"], &node["id"]);
    }
    let document = from_json(&raw.to_string()).expect("reads");
    validate(&document).expect("holds");
    for node in &document.manifest.pages[0].nodes {
        let Some(expected) = instances["fills"].get(node.id.as_str()) else {
            continue;
        };
        let resolved = lh_core::components::resolve_instance(&document, node, ArtworkTheme::Light);
        // The layers of a resolved instance already have their styles and values.
        let root = serde_json::to_value(&resolved.resolved_nodes[0].node).expect("json");
        let fill = &root["surface"]["fills"][0]["paint"]["color"];
        assert_eq!(
            &json!([fill["r"], fill["g"], fill["b"]]),
            expected,
            "{}",
            node.id
        );
    }
}

#[test]
fn the_style_commands_of_the_fixture_answer_as_it_says() {
    let file = file();
    let document = from_json(&file["document"].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    for (index, step) in file["steps"].as_array().expect("steps").iter().enumerate() {
        let at = format!("step {index}: {}", step["operations"]);
        let batch = Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(&step["operations"]),
        };
        let applied = store.apply_batch(&batch);
        if let Some(refused) = step["refused"].as_str() {
            let answer = applied.map_or_else(|error| code(&error), |_| "applied");
            assert_eq!(answer, refused, "{at}");
            continue;
        }
        applied.unwrap_or_else(|error| panic!("{at}: {error}"));
        let got = written(&store.current);
        assert_eq!(got["styles"], step["after"]["styles"], "{at}");
        let looks = layers(&store.current);
        for (id, look) in step["after"]["layers"].as_object().expect("layers") {
            assert_eq!(&looks[id], look, "{at}: {id}");
        }
    }
}
