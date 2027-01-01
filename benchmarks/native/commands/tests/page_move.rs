//! V5-F11: duplicating a page and moving layers to another page, by the cases the TypeScript core reads.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Map, Value, json};

const MOVES: &str = include_str!("../../../../packages/core/src/__fixtures__/page-move-cases.json");
const COPIES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/page-copy-cases.json");

/// The operations of the TypeScript core, `{"kind": "X", …}`, as this core reads them: `{"X": {…}}`.
fn native(operation: &Value) -> Value {
    let mut fields = operation.as_object().unwrap().clone();
    let kind = fields.remove("kind").unwrap();
    let mut wrapped = Map::new();
    wrapped.insert(kind.as_str().unwrap().to_string(), Value::Object(fields));
    Value::Object(wrapped)
}

fn apply(store: &mut DocumentStore, operations: &Value) -> Result<(), String> {
    let operations: Vec<Value> = operations.as_array().unwrap().iter().map(native).collect();
    let batch: Batch = serde_json::from_value(json!({
        "expected_revision": store.revision,
        "idempotency_key": null,
        "operations": operations,
    }))
    .map_err(|e| e.to_string())?;
    store
        .apply_batch(&batch)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn written(store: &DocumentStore) -> Value {
    serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap()
}

/// Numbers compare by value: `440` and `440.0` are the same place.
fn plain(value: &Value) -> Value {
    match value {
        Value::Number(number) => json!(number.as_f64()),
        Value::Array(items) => Value::Array(items.iter().map(plain).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(key, item)| (key.clone(), plain(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// What a case names of a page: its roots, its layers in their stored order, sections, start screen and links.
fn state(page: &Value) -> Value {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let layers: Vec<Value> = list(&page["nodes"])
        .iter()
        .map(|node| {
            let g = &node["geometry"];
            json!([
                node["id"],
                node["parent_id"],
                g["x"],
                g["y"],
                g["width"],
                g["height"],
                node["size_mode"][0],
                node["size_mode"][1]
            ])
        })
        .collect();
    let mut sections = Map::new();
    for section in list(&page["sections"]) {
        sections.insert(
            section["id"].as_str().unwrap().to_string(),
            section["frame_ids"].clone(),
        );
    }
    let mut links = Map::new();
    for link in list(&page["prototype"]["links"]) {
        links.insert(
            link["id"].as_str().unwrap().to_string(),
            json!([link["source_node_id"], link["target_frame_id"]]),
        );
    }
    let mut state = json!({
        "id": page["id"],
        "roots": page["ordered_root_ids"],
        "layers": layers,
        "sections": sections,
        "start": page["prototype"]["start_frame_id"],
        "links": links,
    });
    let overrides: Map<String, Value> = list(&page["nodes"])
        .iter()
        .filter(|node| !list(&node["width_overrides"]).is_empty())
        .map(|node| {
            (
                node["id"].as_str().unwrap().to_string(),
                node["width_overrides"].clone(),
            )
        })
        .collect();
    if !overrides.is_empty() {
        state["overrides"] = Value::Object(overrides);
    }
    state
}

/// Ids in the fixtures are `{"value": …}`, as the TypeScript core holds them; a file writes them as strings.
fn bare(value: &Value) -> Value {
    match value {
        Value::Object(fields) if fields.len() == 1 && fields.contains_key("value") => {
            fields["value"].clone()
        }
        Value::Array(items) => Value::Array(items.iter().map(bare).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(key, item)| (key.clone(), bare(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn run(fixture: &str) {
    let fixture: Value = serde_json::from_str(fixture).unwrap();
    let document = serde_json::to_string(&bare(&fixture["document"])).unwrap();
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut shown = lh_core::from_json(&document).unwrap();
        for (id, degrees) in case["turn"].as_object().into_iter().flatten() {
            let degrees = degrees.as_f64().unwrap() as f32;
            for page in &mut shown.manifest.pages {
                for node in page.nodes.iter_mut().filter(|node| node.id.as_str() == id) {
                    node.geometry.rotation = degrees;
                }
            }
        }
        let mut store = DocumentStore::new(shown).unwrap();
        let before = written(&store)["manifest"]["pages"].clone();
        let result = apply(&mut store, &bare(&case["operations"]));
        if let Some(error) = case["error"].as_str() {
            let said = result.expect_err(name).to_lowercase();
            assert!(said.contains(&error.to_lowercase()), "{name}: {said}");
            assert_eq!(written(&store)["manifest"]["pages"], before, "{name}");
            continue;
        }
        result.expect(name);
        let pages: Vec<Value> = written(&store)["manifest"]["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(state)
            .collect();
        assert_eq!(plain(&json!(pages)), plain(&bare(&case["pages"])), "{name}");
        for (id, degrees) in case["rotations"].as_object().into_iter().flatten() {
            let turned = store
                .current
                .manifest
                .pages
                .iter()
                .flat_map(|page| &page.nodes);
            let turned = turned.into_iter().find(|node| node.id.as_str() == id);
            let turned = f64::from(turned.expect(name).geometry.rotation);
            assert_eq!(Some(turned), degrees.as_f64(), "{name}: {id}");
        }
        store.undo().expect(name);
        assert_eq!(written(&store)["manifest"]["pages"], before, "{name}: undo");
    }
}

#[test]
fn layers_move_to_another_page() {
    run(MOVES);
}

#[test]
fn a_page_is_duplicated() {
    run(COPIES);
}

#[test]
fn a_copied_page_points_its_masks_and_boolean_shapes_at_the_copies() {
    let fixture: Value = serde_json::from_str(COPIES).unwrap();
    let mut document = bare(&fixture["document"]);
    for node in document["manifest"]["pages"][0]["nodes"]
        .as_array_mut()
        .unwrap()
    {
        match node["id"].as_str().unwrap() {
            "label" => node["surface"] = json!({"mask": {"kind": "alpha", "mask_id": "back"}}),
            "screen1" => {
                node["surface"] =
                    json!({"boolean": {"op": "union", "argument_ids": ["card", "inst"]}});
            }
            _ => {}
        }
    }
    let loaded = lh_core::from_json(&document.to_string()).unwrap();
    let mut store = DocumentStore::new(loaded).unwrap();
    apply(
        &mut store,
        &json!([{"kind": "DuplicatePage", "id": "p-a", "new_id": "p-c", "name": "A copy"}]),
    )
    .unwrap();
    let pages = written(&store)["manifest"]["pages"].clone();
    let nodes = |page: usize| pages[page]["nodes"].as_array().unwrap().clone();
    let (original, copy) = (nodes(0), nodes(1));
    // The copy of the layer at the same place in the page.
    let twin = |id: &str| {
        let at = original.iter().position(|node| node["id"] == id).unwrap();
        copy[at].clone()
    };
    assert_eq!(
        twin("label")["surface"]["mask"]["mask_id"],
        twin("back")["id"]
    );
    assert_eq!(
        twin("screen1")["surface"]["boolean"]["argument_ids"],
        json!([twin("card")["id"], twin("inst")["id"]])
    );
}

/// The core of the editor reads the same cases (`pageCopy.test.ts`).
#[test]
fn a_copied_page_points_its_links_at_the_copies() {
    let fixture: Value = serde_json::from_str(COPIES).unwrap();
    let cases: Value = serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/page-copy-link-cases.json"
    ))
    .unwrap();
    let links = cases["links"].as_object().unwrap();
    let mut document = bare(&fixture["document"]);
    for node in document["manifest"]["pages"][0]["nodes"]
        .as_array_mut()
        .unwrap()
    {
        if let Some(link) = links.get(node["id"].as_str().unwrap()) {
            node["link"] = json!({"to": link[0]});
        }
    }
    let loaded = lh_core::from_json(&document.to_string()).unwrap();
    let mut store = DocumentStore::new(loaded).unwrap();
    apply(
        &mut store,
        &json!([{"kind": "DuplicatePage", "id": "p-a", "new_id": "p-c", "name": "A copy"}]),
    )
    .unwrap();
    let pages = written(&store)["manifest"]["pages"].clone();
    let nodes = |page: usize| pages[page]["nodes"].as_array().unwrap().clone();
    let (original, copy) = (nodes(0), nodes(1));
    let twin = |id: &str| {
        let at = original.iter().position(|node| node["id"] == id).unwrap();
        copy[at].clone()
    };
    for (id, link) in links {
        let to = link[1].as_str().unwrap();
        let expected = match to.strip_prefix("node:@") {
            Some(layer) => format!("node:{}", twin(layer)["id"].as_str().unwrap()),
            None => to.to_string(),
        };
        assert_eq!(twin(id)["link"]["to"], json!(expected), "{id}");
    }
    let card = original.iter().find(|node| node["id"] == "card").unwrap();
    assert_eq!(card["link"]["to"], "node:screen2");
}

/// What the format got after 0.4.11 was first written stays with a page that is copied.
#[test]
fn a_copied_page_keeps_its_modes_areas_guides_and_sections() {
    let fixture: Value = serde_json::from_str(COPIES).unwrap();
    let mut document = bare(&fixture["document"]);
    document["token_collections"] = json!([{"id": "brand", "name": "Brand",
        "modes": [{"id": "day", "name": "Day"}, {"id": "night", "name": "Night"}]}]);
    let page = &mut document["manifest"]["pages"][0];
    page["modes"] = json!({"brand": "night"});
    page["export_areas"][0]["export_settings"] = json!([{"format": "png", "outside": true}]);
    let loaded = lh_core::from_json(&document.to_string()).unwrap();
    let mut store = DocumentStore::new(loaded).unwrap();
    let before = written(&store)["manifest"]["pages"][0].clone();
    apply(
        &mut store,
        &json!([{"kind": "DuplicatePage", "id": "p-a", "new_id": "p-c", "name": "A copy"}]),
    )
    .unwrap();
    let copy = written(&store)["manifest"]["pages"][1].clone();
    for key in ["modes", "canvas_color"] {
        assert!(!before[key].is_null(), "{key}");
        assert_eq!(copy[key], before[key], "{key}");
    }
    for key in ["export_areas", "guides", "sections"] {
        assert_eq!(
            copy[key].as_array().map(Vec::len),
            before[key].as_array().map(Vec::len),
            "{key}"
        );
    }
    assert_eq!(
        copy["export_areas"][0]["export_settings"],
        before["export_areas"][0]["export_settings"]
    );
}
