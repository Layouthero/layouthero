//! The measure of the design note for release 0.5.1: a page of 1,000 items in baseline rows, solved
//! again while the width changes, against the same page without baseline. Run it in a release build:
//! `cargo test --release -p lh-layout --test baseline_measure -- --ignored --nocapture`

use std::collections::HashSet;

use lh_core::Id;
use lh_layout::{LayoutEngine, run_layout};
use serde_json::{Value, json};

fn node(id: &str, kind: &str, size: [f64; 2], modes: [&str; 2], extra: Value) -> Value {
    let mut node = json!({"id": id, "kind": kind, "name": id, "parent_id": null, "children": [],
        "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": size[0], "height": size[1], "rotation": 0},
        "layout": "none", "size_mode": modes, "min": [0, 0], "max": [10000, 10000],
        "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null});
    for (key, value) in extra.as_object().unwrap() {
        node[key] = value.clone();
    }
    node
}

fn flow(kind: &str, baseline: bool) -> Value {
    let mut body = json!({"gap": 8, "align": "start",
        "padding": {"top": 4, "right": 4, "bottom": 4, "left": 4}});
    if baseline {
        body["baseline"] = json!(true);
    }
    json!({ kind: body })
}

fn text(id: &str, parent: &str, fill: bool, size: f64) -> Value {
    node(
        id,
        "text",
        [80.0, 20.0],
        [if fill { "fill" } else { "fixed" }, "hug"],
        json!({"parent_id": parent, "text": {"characters": "a line of a price list",
            "font_size": size, "font_id": lh_text::PINNED_FONT_ID}}),
    )
}

/// 100 rows of 10 items: texts of three sizes, boxes, a text that fills and a frame with a text in it.
fn page(baseline: bool) -> (Vec<Value>, Vec<String>) {
    let mut nodes = Vec::new();
    let mut rows = Vec::new();
    for row in 0..100 {
        let row_id = format!("row{row}");
        let mut children = Vec::new();
        for index in 0..10 {
            let id = format!("i{row}-{index}");
            match index {
                2 | 7 => nodes.push(node(
                    &id,
                    "rect",
                    [40.0, 24.0],
                    ["fixed", "fixed"],
                    json!({"parent_id": row_id}),
                )),
                4 => nodes.push(text(&id, &row_id, true, 14.0)),
                5 => {
                    let inner = format!("{id}-t");
                    nodes.push(node(
                        &id,
                        "frame",
                        [60.0, 30.0],
                        ["hug", "hug"],
                        json!({"parent_id": row_id,
                        "children": [inner], "layout": flow("row", false)}),
                    ));
                    nodes.push(text(&inner, &id, false, 18.0));
                }
                _ => nodes.push(text(&id, &row_id, false, 12.0 + f64::from(index % 3) * 4.0)),
            }
            children.push(id);
        }
        nodes.push(node(
            &row_id,
            "frame",
            [1440.0, 40.0],
            ["fill", "hug"],
            json!({"parent_id": "root",
            "children": children, "layout": flow("row", baseline)}),
        ));
        rows.push(row_id);
    }
    (nodes, rows)
}

fn measure(baseline: bool) -> (f64, f64, f64) {
    let (items, rows) = page(baseline);
    let root = |width: f64| {
        node(
            "root",
            "frame",
            [width, 900.0],
            ["fixed", "hug"],
            json!({"children": rows, "layout": flow("column", false)}),
        )
    };
    let parsed = |value: &Value| -> lh_core::Node {
        let document = json!({"components": [], "tokens": [], "manifest": {"active_branch": null,
            "created_at": "2026-12-28T00:00:00.000Z", "document_id": "doc", "format_version": 1,
            "pages": [{"id": "page", "name": "Page", "ordered_root_ids": [], "nodes": [value]}],
            "project_id": "proj", "required_features": [], "revision": 1, "title": "T",
            "updated_at": "2026-12-28T00:00:00.000Z"}});
        lh_core::from_json(&document.to_string())
            .unwrap()
            .manifest
            .pages[0]
            .nodes[0]
            .clone()
    };
    let root_id = Id::parse("root").unwrap();
    let mut engine = LayoutEngine::new(1440.0, 900.0);
    for item in &items {
        let item = parsed(item);
        engine.add_node(&item, item.parent_id.clone());
    }
    engine.add_node(&parsed(&root(1440.0)), None);
    let started = std::time::Instant::now();
    run_layout(&mut engine, std::slice::from_ref(&root_id), None);
    let first = started.elapsed().as_secs_f64() * 1000.0;
    let mut times: Vec<f64> = (0..200)
        .map(|step| {
            engine.update_node(
                &parsed(&root(1440.0 - f64::from(step % 100) * 6.0 - 1.0)),
                None,
            );
            let dirty: HashSet<Id> = [root_id.clone()].into();
            let started = std::time::Instant::now();
            run_layout(&mut engine, std::slice::from_ref(&root_id), Some(&dirty));
            started.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    times.sort_by(f64::total_cmp);
    (first, times[100], times[190])
}

#[test]
#[ignore = "a measure of time"]
fn a_thousand_items_in_baseline_rows() {
    for round in 0..3 {
        let without = measure(false);
        let with = measure(true);
        for (name, (first, median, p95)) in [("without baseline", without), ("with baseline", with)]
        {
            println!(
                "round {round}, {name}: first {first:.2} ms, one width step median {median:.3} ms, p95 {p95:.3} ms"
            );
        }
        println!(
            "round {round}: baseline costs {:+.1}% at the median, {:+.1}% at first layout",
            (with.1 / without.1 - 1.0) * 100.0,
            (with.0 / without.0 - 1.0) * 100.0
        );
    }
}
