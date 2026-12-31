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
                // The web drops an emptied `token_bindings` on write; the native core writes `{}`.
                let bindings = match &node["token_bindings"] {
                    Value::Object(map) if map.is_empty() => Value::Null,
                    other => other.clone(),
                };
                let look = json!([
                    node["paint"],
                    node["surface"],
                    node["fill_color_opacity"],
                    node["style"],
                    node["effect_style"],
                    bindings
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
fn the_accepted_are_read_and_written_back_without_the_null() {
    for case in file()["accepted"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let document = from_json(&changed(&case["set"])).expect(why);
        validate(&document).expect(why);
        let written: Value =
            serde_json::from_str(&to_json(&document).expect("writes")).expect("json");
        assert!(
            written["styles"]
                .as_array()
                .expect("styles")
                .iter()
                .all(|style| style.get("corners").is_none()),
            "{why}: {written}"
        );
        let needs = written["manifest"]["required_features"]
            .as_array()
            .expect("required_features");
        assert!(
            !needs.iter().any(|name| name == "styles.corners.1"),
            "{why}: {needs:?}"
        );
        let again = from_json(&to_json(&document).expect("writes")).expect("reads its own file");
        assert_eq!(again, document, "{why}");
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

#[test]
fn an_instance_value_naming_a_cornered_style_draws_its_corners_through_push_and_reset() {
    let mut raw = file()["document"].clone();
    raw["components"] = json!([{
        "id": "chip", "name": "Chip", "root_node_id": "root", "overrides_whitelist": ["root.style"],
        "nodes": [json!({
            "id": "root", "kind": "frame", "name": "root", "parent_id": Value::Null, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
            "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}, "asset_ref": Value::Null,
            "component_ref": Value::Null, "overrides": {}, "semantic_role": Value::Null,
            "surface": {"corners": {"radii": [3.0, 3.0, 3.0, 3.0], "smooth": 0.0, "proportion_lock": false}},
        })],
    }]);
    raw["styles"].as_array_mut().expect("styles").push(json!({
        "id": "cornered", "name": "Cornered", "kind": "appearance",
        "fills": [{"id": "f", "visible": true, "opacity": 1, "blend": "normal", "paint": {"kind": "solid", "color": {"r": 9, "g": 9, "b": 9, "a": 255}}}],
        "corners": {"radii": [8.0, 8.0, 8.0, 8.0], "smooth": 0.5, "proportion_lock": true},
    }));
    let page = &mut raw["manifest"]["pages"][0];
    page["nodes"].as_array_mut().expect("nodes").push(json!({
        "id": "inst", "kind": "instance", "name": "inst", "parent_id": Value::Null, "children": [],
        "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}, "asset_ref": Value::Null,
        "component_ref": "chip", "overrides": {"root.style": "cornered"}, "semantic_role": Value::Null,
    }));
    page["ordered_root_ids"]
        .as_array_mut()
        .expect("roots")
        .push(Value::String("inst".to_owned()));
    let mut store =
        DocumentStore::new(from_json(&raw.to_string()).expect("document")).expect("store");
    let drawn = |store: &DocumentStore| {
        let instance = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == "inst")
            .expect("inst");
        let resolved =
            lh_core::components::resolve_instance(&store.current, instance, ArtworkTheme::Light);
        resolved.resolved_nodes[0]
            .node
            .surface
            .as_ref()
            .and_then(|surface| surface.corners.clone())
            .expect("corners")
    };
    let style_corners = lh_core::surface::CornerRadii {
        radii: [8.0, 8.0, 8.0, 8.0],
        smooth: 0.5,
        proportion_lock: true,
    };
    assert_eq!(drawn(&store), style_corners);
    store
        .apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(
                &json!([{"kind": "PushOverrides", "instance_id": "inst", "confirm": true}]),
            ),
        })
        .expect("push");
    assert_eq!(
        store.current.components[0].nodes[0].style.as_deref(),
        Some("cornered")
    );
    assert!(
        store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == "inst")
            .expect("inst")
            .overrides
            .is_empty()
    );
    assert_eq!(drawn(&store), style_corners);
    store
        .apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(
                &json!([{"kind": "ResetOverride", "instance_id": "inst", "key": "root.style"}]),
            ),
        })
        .expect("reset");
    assert_eq!(drawn(&store), style_corners);
}

#[test]
fn taking_the_corners_away_leaves_the_feature_and_gives_layers_their_own_back() {
    let mut raw = file()["document"].clone();
    raw["styles"][0]["corners"] =
        json!({"radii": [8.0, 8.0, 8.0, 8.0], "smooth": 0.5, "proportion_lock": true});
    let nodes = raw["manifest"]["pages"][0]["nodes"]
        .as_array_mut()
        .expect("nodes");
    let box_node = nodes
        .iter_mut()
        .find(|node| node["id"] == "box")
        .expect("box");
    box_node["surface"] = json!({"corners": {"radii": [3.0, 3.0, 3.0, 3.0], "smooth": 0.0, "proportion_lock": false}});
    let mut store =
        DocumentStore::new(from_json(&raw.to_string()).expect("document")).expect("store");
    let needs = |store: &DocumentStore| -> Vec<String> {
        let written: Value =
            serde_json::from_str(&to_json(&store.current).expect("writes")).expect("json");
        written["manifest"]["required_features"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|name| name.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default()
    };
    assert!(needs(&store).iter().any(|name| name == "styles.corners.1"));
    store
        .apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(
                &json!([{"kind": "UpdateStyle", "id": "card", "patch": {"corners": null}}]),
            ),
        })
        .expect("corners removed");
    assert!(
        !needs(&store).iter().any(|name| name == "styles.corners.1"),
        "{:?}",
        needs(&store)
    );
    assert!(store.current.styles[0].corners.is_none());
    let node = store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == "box")
        .expect("box");
    let shown = lh_core::styles::styled_node(&store.current, node);
    assert_eq!(
        shown
            .surface
            .as_ref()
            .and_then(|surface| surface.corners.as_ref())
            .expect("own corners"),
        &lh_core::surface::CornerRadii {
            radii: [3.0, 3.0, 3.0, 3.0],
            smooth: 0.0,
            proportion_lock: false
        }
    );
}

#[test]
fn move_style_puts_a_style_at_the_index_and_undo_takes_it_back() {
    let document = from_json(&file()["document"].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    let ids = |store: &DocumentStore| -> Vec<String> {
        store
            .current
            .styles
            .iter()
            .map(|style| style.id.to_string())
            .collect()
    };
    assert_eq!(
        ids(&store).join(","),
        "card,raised,bare,soft,sided,fills-only"
    );
    let apply = |store: &mut DocumentStore, index: usize| {
        store.apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(&json!([{"kind": "MoveStyle", "id": "bare", "index": index}])),
        })
    };
    apply(&mut store, 0).expect("to the front");
    assert_eq!(
        ids(&store).join(","),
        "bare,card,raised,soft,sided,fills-only"
    );
    apply(&mut store, 5).expect("to the end");
    assert_eq!(
        ids(&store).join(","),
        "card,raised,soft,sided,fills-only,bare"
    );
    assert!(apply(&mut store, 6).is_err());
    store.undo().expect("undo");
    assert_eq!(
        ids(&store).join(","),
        "bare,card,raised,soft,sided,fills-only"
    );
}

#[test]
fn instances_keep_their_look_when_the_style_they_chose_is_deleted() {
    let file = file();
    for case in file["detached"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let mut raw = file["document"].clone();
        let push = |list: &mut Value, item: &Value| {
            list.as_array_mut().expect("list").push(item.clone());
        };
        for component in case["components"].as_array().expect("components") {
            push(&mut raw["components"], component);
        }
        push(&mut raw["styles"], &case["style"]);
        let page = &mut raw["manifest"]["pages"][0];
        for node in case["nodes"].as_array().expect("nodes") {
            push(&mut page["nodes"], node);
            push(&mut page["ordered_root_ids"], &node["id"]);
        }
        let mut store = DocumentStore::new(from_json(&raw.to_string()).expect(why)).expect(why);
        let style = case["style"]["id"].as_str().expect("id");
        store
            .apply_batch(&Batch {
                expected_revision: store.revision,
                idempotency_key: None,
                operations: operations(&json!([
                    { "kind": "DeleteStyle", "id": style, "detach": true }
                ])),
            })
            .expect(why);
        let after = written(&store.current);
        let given = |list: &str, id: &Value| {
            case[list]
                .as_array()
                .expect("list")
                .iter()
                .any(|item| item["id"] == *id)
        };
        let lets: serde_json::Map<String, Value> = after["components"]
            .as_array()
            .expect("components")
            .iter()
            .filter(|item| given("components", &item["id"]))
            .map(|item| {
                let id = item["id"].as_str().expect("id").to_string();
                (id, item["overrides_whitelist"].clone())
            })
            .collect();
        let overrides: serde_json::Map<String, Value> = after["manifest"]["pages"][0]["nodes"]
            .as_array()
            .expect("nodes")
            .iter()
            .filter(|item| given("nodes", &item["id"]))
            .map(|item| {
                let id = item["id"].as_str().expect("id").to_string();
                (id, item["overrides"].clone())
            })
            .collect();
        assert_eq!(
            json!({ "lets": lets, "overrides": overrides }),
            plain(case["after"].clone()),
            "{why}"
        );
    }
}
