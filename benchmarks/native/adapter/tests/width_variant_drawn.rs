//! `components.width-variant.1` in the engine: the shared `drawn` cases, which `expandInstances` answers too.
#![recursion_limit = "256"]

use lh_adapter::{ProjectionProfile, ProjectionSession, drawn_sizes};
use serde_json::Value;

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/width-variant-cases.json");

/// The boxes of every layer drawn, expanded ones included.
fn boxes(document: &Value) -> std::collections::BTreeMap<String, [f32; 2]> {
    drawn_sizes(&document.to_string(), 1440.0, 900.0).unwrap()
}

#[test]
fn the_engine_draws_the_variant_of_the_width_of_the_frame() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let mut wrong = Vec::new();
    for case in cases["drawn"].as_array().unwrap() {
        let found = boxes(&case["document"]);
        for (id, size) in case["layers"].as_object().unwrap() {
            let want = [
                size[0].as_f64().unwrap() as f32,
                size[1].as_f64().unwrap() as f32,
            ];
            if found.get(id) != Some(&want) {
                wrong.push(format!(
                    "{}: {id} is {:?}, not {want:?}",
                    case["name"],
                    found.get(id)
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The sizes of every layer of the page that the browser test of the export measures. `WRITE_PAGE=1`
/// writes them into the file that holds the page.
#[test]
fn the_page_of_the_browser_test_has_the_sizes_of_the_engine() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../packages/core/src/__fixtures__/width-variant-page.json"
    );
    let mut page: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let document = page["document"].to_string();
    let sizes: Value = [390.0_f32, 500.0, 900.0]
        .iter()
        .map(|width| {
            let drawn = drawn_sizes(&document, *width, 900.0).unwrap();
            (width.to_string(), serde_json::to_value(drawn).unwrap())
        })
        .collect::<serde_json::Map<_, _>>()
        .into();
    if std::env::var_os("WRITE_PAGE").is_some() {
        page["sizes"] = sizes;
        std::fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&page).unwrap()),
        )
        .unwrap();
        return;
    }
    assert_eq!(page["sizes"], sizes);
}

/// The limit on layers counts what is drawn: a variant with more layers than the usual one reaches it
/// only at its width, and the document alone does not say so.
#[test]
fn the_limit_on_layers_counts_the_variant_that_is_drawn() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let mut document = cases["drawn"][0]["document"].clone();
    let layer = document["components"][0]["nodes"][0].clone();
    let place = |id: &str, kind: &str, parent: Option<&str>, children: Vec<String>| {
        let mut node = layer.clone();
        node["id"] = id.into();
        node["name"] = id.into();
        node["kind"] = kind.into();
        node["parent_id"] = parent.map_or(Value::Null, Into::into);
        node["children"] = serde_json::to_value(children).unwrap();
        node
    };
    let component = |id: &str, nodes: Vec<Value>| serde_json::json!({"id": id, "name": id, "root_node_id": format!("{id}-root"), "overrides_whitelist": [], "nodes": nodes});
    // A block of 200 layers, and a Phone variant with 60 of them: over ten thousand layers.
    let names: Vec<String> = (0..199).map(|at| format!("b{at}")).collect();
    let mut block = vec![place("block-root", "frame", None, names.clone())];
    block.extend(
        names
            .iter()
            .map(|id| place(id, "rect", Some("block-root"), Vec::new())),
    );
    let held: Vec<String> = (0..60).map(|at| format!("n{at}")).collect();
    let mut many = vec![place("mp-root", "frame", None, held.clone())];
    many.extend(held.iter().map(|id| {
        let mut node = place(id, "instance", Some("mp-root"), Vec::new());
        node["component_ref"] = "block".into();
        node["paint"] = "none".into();
        node
    }));
    let few = component("md", vec![place("md-root", "frame", None, Vec::new())]);
    document["components"] =
        serde_json::json!([component("block", block), few, component("mp", many)]);
    document["component_sets"] = serde_json::json!([{"id": "many", "name": "Many", "width_axis": "Size",
        "axes": [{"name": "Size", "values": ["Desktop", "Phone"]}],
        "members": [{"component_id": "md", "values": ["Desktop"]}, {"component_id": "mp", "values": ["Phone"]}]}]);
    document["manifest"]["required_features"] =
        serde_json::json!(["components.sets.1", "components.width-variant.1"]);
    let mut frame = place("frame", "frame", None, vec!["one".into()]);
    frame["geometry"]["width"] = 400.0.into();
    let mut one = place("one", "instance", Some("frame"), Vec::new());
    one["component_ref"] = "md".into();
    one["paint"] = "none".into();
    for (width, over) in [(400.0, true), (900.0, false)] {
        frame["geometry"]["width"] = width.into();
        document["manifest"]["pages"][0] = serde_json::json!({"id": "page", "name": "P",
            "nodes": [frame, one], "ordered_root_ids": ["frame"]});
        let session = ProjectionSession::open_profile(
            &document.to_string(),
            1440.0,
            900.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let found = session
            .scene()
            .unwrap()
            .diagnostics
            .iter()
            .any(|item| item.message.contains("expansion limit"));
        assert_eq!(found, over, "at {width} px");
    }
}

/// A Phone variant that holds the usual one of its own set would hold itself at that width: it is
/// drawn empty, once, and said.
#[test]
fn a_variant_that_would_hold_itself_at_a_width_is_drawn_empty() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let mut document = cases["drawn"][0]["document"].clone();
    let mut inner = document["manifest"]["pages"][0]["nodes"][1].clone();
    inner["id"] = "again".into();
    inner["parent_id"] = "bp-root".into();
    inner["overrides"] = serde_json::json!({});
    let narrow = &mut document["components"][1];
    narrow["nodes"][0]["children"] = serde_json::json!(["bp-label", "again"]);
    narrow["nodes"].as_array_mut().unwrap().push(inner);
    let session = ProjectionSession::open_profile(
        &document.to_string(),
        1440.0,
        900.0,
        ProjectionProfile::Shapes,
    )
    .unwrap();
    assert!(
        session
            .scene()
            .unwrap()
            .diagnostics
            .iter()
            .any(|item| item.message.contains("cycle")),
        "{:?}",
        session.scene().unwrap().diagnostics
    );
}

/// Printed, not asserted: `cargo test --release -p lh-adapter --test width_variant_drawn -- --ignored --nocapture`.
#[test]
#[ignore = "a measurement"]
fn two_hundred_instances_with_and_without_the_axis() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let mut base = cases["drawn"][0]["document"].clone();
    let nodes = base["manifest"]["pages"][0]["nodes"].clone();
    let (mut frame, one) = (nodes[0].clone(), nodes[1].clone());
    let held: Vec<Value> = (0..200)
        .map(|at| {
            let mut node = one.clone();
            node["id"] = format!("i{at}").into();
            node["overrides"] = serde_json::json!({"caption": format!("Item {at}")});
            node["geometry"]["y"] = (at * 50).into();
            node
        })
        .collect();
    frame["children"] = held.iter().map(|node| node["id"].clone()).collect();
    let mut hug = frame.clone();
    hug["size_mode"] = serde_json::json!(["hug", "hug"]);
    hug["layout"] = serde_json::json!({"column": {"gap": 2, "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}, "align": "start"}});
    for (name, root) in [("fixed frame", &frame), ("hug frame", &hug)] {
        let mut all = vec![root.clone()];
        all.extend(held.clone());
        base["manifest"]["pages"][0]["nodes"] = all.into();
        let with = base.to_string();
        let mut plain = base.clone();
        plain["component_sets"][0]
            .as_object_mut()
            .unwrap()
            .remove("width_axis");
        plain["manifest"]["required_features"] = serde_json::json!([
            "components.properties.2",
            "components.sets.1",
            "layout.width-overrides.1"
        ]);
        for (label, document) in [
            ("without the axis", plain.to_string()),
            ("with the axis", with),
        ] {
            let mut times: Vec<f64> = (0..9)
                .map(|_| {
                    let start = std::time::Instant::now();
                    ProjectionSession::open_profile(
                        &document,
                        1440.0,
                        900.0,
                        ProjectionProfile::Shapes,
                    )
                    .unwrap();
                    start.elapsed().as_secs_f64() * 1000.0
                })
                .collect();
            times.sort_by(f64::total_cmp);
            println!("200 instances, {name}, {label}: median {:.1} ms", times[4]);
        }
    }
}
