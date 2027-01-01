//! Shared cases of `layout.item.1` (`align_self`), read from the one JSON the TypeScript core
//! also reads (`packages/core/src/__fixtures__/layout-item-cases.json`).

use lh_core::{Alignment, Geometry, Id, Layout, Node, NodeKind, Padding, Paint, SizeMode};
use lh_layout::{LayoutEngine, run_layout};
use serde_json::Value;
use std::collections::BTreeMap;

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/layout-item-cases.json");

fn node(id: &str) -> Node {
    Node {
        shape: None,
        own_size: None,
        variant_tokens: BTreeMap::new(),
        effect_style: None,
        style: None,
        modes_in_force: None,
        modes: Default::default(),
        id: Id::parse(id).unwrap(),
        kind: NodeKind::Rect,
        name: id.to_string(),
        parent_id: None,
        children: vec![],
        visible: true,
        locked: false,
        geometry: Geometry {
            x: 0.0,
            y: 0.0,
            width: 40.0,
            height: 20.0,
            rotation: 0.0,
        },
        layout: Layout::None,
        size_mode: (SizeMode::Fixed, SizeMode::Fixed),
        min: (0.0, 0.0),
        max: (10000.0, 10000.0),
        paint: Paint::None,
        asset_ref: None,
        component_ref: None,
        overrides: Default::default(),
        semantic_role: None,
        text: None,
        token_bindings: None,
        variant: None,
        surface: None,
        placement: None,
        grid_span: None,
        align_self: None,
        margin: None,
        keeps_space: None,
        size_rel: None,
        grid_cell: None,
        stack_order: None,
        width_overrides: Vec::new(),
        opacity: None,
        clip_content: None,
        icon: None,
        baseline_grid: None,
        layout_grids: Vec::new(),
        fill_color_opacity: None,
        slot: None,
        element: None,
        accessibility: None,
        link: None,
        guides: Vec::new(),
        export_settings: None,
    }
}

fn mode(value: &str) -> SizeMode {
    match value {
        "fixed" => SizeMode::Fixed,
        "fill" => SizeMode::Fill,
        "hug" => SizeMode::Hug,
        _ => panic!("unknown size mode {value}"),
    }
}

fn align(value: &str) -> Alignment {
    match value {
        "start" => Alignment::Start,
        "center" => Alignment::Center,
        "end" => Alignment::End,
        "justify" => Alignment::Justify,
        _ => panic!("unknown align {value}"),
    }
}

fn layout_item(case: &Value) -> Layout {
    let padding = match case.get("padding").and_then(Value::as_object) {
        Some(sides) => Padding {
            top: sides.get("top").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            right: sides.get("right").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            bottom: sides.get("bottom").and_then(Value::as_f64).unwrap_or(0.0) as f32,
            left: sides.get("left").and_then(Value::as_f64).unwrap_or(0.0) as f32,
        },
        None => Padding::default(),
    };
    let gap = case["gap"].as_f64().unwrap_or(0.0) as f32;
    let row_gap = case["row_gap"].as_f64().unwrap_or(0.0) as f32;
    let align = align(case["align"].as_str().unwrap());
    let baseline = case.get("baseline").and_then(Value::as_bool) == Some(true);
    let reverse = case.get("reverse").and_then(Value::as_bool);
    let stacking = case
        .get("stacking")
        .map(|value| serde_json::from_value(value.clone()).unwrap());
    let distribute = case
        .get("distribute")
        .map(|value| serde_json::from_value(value.clone()).unwrap());
    match case["kind"].as_str().unwrap() {
        "row" => Layout::Row {
            reverse,
            stacking,
            gap,
            padding,
            align,
            distribute,
            baseline,
            strokes_take_space: false,
        },
        "column" => Layout::Column {
            reverse,
            stacking,
            gap,
            padding,
            align,
            distribute,
            baseline,
            strokes_take_space: false,
        },
        "wrap" => Layout::Wrap {
            align_content: None,
            reverse,
            stacking,
            gap,
            row_gap,
            padding,
            align,
            distribute,
            baseline,
            strokes_take_space: false,
        },
        "grid" => Layout::Grid {
            column_tracks: None,
            row_tracks: None,
            stacking,
            columns: case["columns"].as_u64().unwrap() as u32,
            gap,
            row_gap,
            padding,
            align,
            baseline,
            strokes_take_space: false,
        },
        _ => panic!("unknown kind"),
    }
}

/// Build one child (and, for a frame, its children) from the case JSON.
fn build_child(engine: &mut LayoutEngine, raw: &Value, parent_id: Id) -> Id {
    let id = raw["id"].as_str().unwrap();
    let mut child_node = node(id);
    child_node.parent_id = Some(parent_id.clone());
    child_node.geometry.width = raw["width"].as_f64().unwrap_or(40.0) as f32;
    child_node.geometry.height = raw["height"].as_f64().unwrap_or(20.0) as f32;
    let modes = raw["size_mode"].as_array().unwrap();
    child_node.size_mode = (
        mode(modes[0].as_str().unwrap()),
        mode(modes[1].as_str().unwrap()),
    );
    if let Some(min) = raw.get("min").and_then(Value::as_array) {
        child_node.min = (
            min[0].as_f64().unwrap() as f32,
            min[1].as_f64().unwrap() as f32,
        );
    }
    if let Some(max) = raw.get("max").and_then(Value::as_array) {
        child_node.max = (
            max[0].as_f64().unwrap() as f32,
            max[1].as_f64().unwrap() as f32,
        );
    }
    if let Some(visible) = raw.get("visible").and_then(Value::as_bool) {
        child_node.visible = visible;
    }
    if raw.get("keeps_space").and_then(Value::as_bool) == Some(true) {
        child_node.keeps_space = Some(true);
    }
    if let Some(role) = raw.get("semantic_role").and_then(Value::as_str) {
        child_node.semantic_role = Some(role.to_string());
    }
    if let Some(margin) = raw.get("margin").and_then(Value::as_object) {
        let side = |name: &str| margin.get(name).and_then(Value::as_f64).unwrap_or(0.0) as f32;
        child_node.margin = Some(lh_core::layout_item::Margin {
            top: side("top"),
            right: side("right"),
            bottom: side("bottom"),
            left: side("left"),
        });
    }
    if let Some(rel) = raw.get("size_rel").and_then(Value::as_object) {
        let axis = |name: &str| {
            rel.get(name).and_then(Value::as_object).map(|entry| {
                lh_core::layout_item::SizeRelAxis {
                    percent: entry.get("percent").and_then(Value::as_f64).unwrap() as f32,
                    of: match entry.get("of").and_then(Value::as_str).unwrap() {
                        "parent" => lh_core::layout_item::SizeRelOf::Parent,
                        "main_frame" => lh_core::layout_item::SizeRelOf::MainFrame,
                        other => panic!("unknown size_rel of {other}"),
                    },
                }
            })
        };
        child_node.size_rel = Some(lh_core::layout_item::SizeRel {
            width: axis("width"),
            height: axis("height"),
        });
    }
    child_node.stack_order = raw.get("stack_order").and_then(Value::as_i64);
    child_node.grid_span =
        raw.get("span")
            .and_then(Value::as_u64)
            .map(|columns| lh_core::grid_span::GridSpan {
                columns: u32::try_from(columns).unwrap(),
            });
    if let Some(value) = raw.get("align_self").and_then(Value::as_str) {
        child_node.align_self = Some(match value {
            "start" => lh_core::layout_item::AlignSelf::Start,
            "center" => lh_core::layout_item::AlignSelf::Center,
            "end" => lh_core::layout_item::AlignSelf::End,
            "baseline" => lh_core::layout_item::AlignSelf::Baseline,
            _ => panic!("unknown align_self {value}"),
        });
    }
    if let Some(text) = raw.get("text").and_then(Value::as_object) {
        child_node.kind = NodeKind::Text;
        let mut body = lh_core::TextBody::default();
        body.characters = text
            .get("characters")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        body.font_size = text
            .get("font_size")
            .and_then(Value::as_f64)
            .unwrap_or(16.0) as f32;
        body.font_id = text
            .get("font_id")
            .and_then(Value::as_str)
            .unwrap_or("inter-regular-4.0")
            .to_string();
        if text.get("trim").and_then(Value::as_str) == Some("cap") {
            body.layout.trim = Some(lh_core::TextTrim::Cap);
        }
        child_node.text = Some(body);
    }
    if let Some(layout) = raw.get("layout").and_then(Value::as_object) {
        // A nested frame of one kind, with the same fields the root takes.
        child_node.layout = match layout.get("kind").and_then(Value::as_str).unwrap() {
            "row" => Layout::Row {
                reverse: None,
                stacking: None,
                gap: layout.get("gap").and_then(Value::as_f64).unwrap_or(0.0) as f32,
                padding: Padding::default(),
                align: Alignment::Start,
                distribute: None,
                baseline: false,
                strokes_take_space: false,
            },
            "none" => Layout::None,
            other => panic!("nested layout {other} not built by this harness"),
        };
        if let Some(sides) = layout.get("padding").and_then(Value::as_object) {
            if let Layout::Row { padding, .. } = &mut child_node.layout {
                *padding = Padding {
                    top: sides.get("top").and_then(Value::as_f64).unwrap_or(0.0) as f32,
                    right: sides.get("right").and_then(Value::as_f64).unwrap_or(0.0) as f32,
                    bottom: sides.get("bottom").and_then(Value::as_f64).unwrap_or(0.0) as f32,
                    left: sides.get("left").and_then(Value::as_f64).unwrap_or(0.0) as f32,
                };
            }
        }
    }
    let child_id = child_node.id.clone();
    engine.add_node(&child_node, Some(parent_id.clone()));
    if let Some(kids) = raw.get("children").and_then(Value::as_array) {
        let mut ids = Vec::new();
        for kid in kids {
            ids.push(build_child(engine, kid, child_id.clone()));
        }
        engine.nodes.get_mut(&child_id).unwrap().children = ids;
    }
    child_id
}

#[test]
fn align_self_places_items_on_the_cross_axis() {
    let file: Value = serde_json::from_str(FILE).unwrap();
    for case in file["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let container = &case["container"];
        let mut root = node("root");
        root.kind = NodeKind::Frame;
        root.geometry.width = container["width"].as_f64().unwrap() as f32;
        root.geometry.height = container["height"].as_f64().unwrap() as f32;
        root.layout = layout_item(case);
        root.size_mode =
            case.get("root_size_mode")
                .map_or((SizeMode::Fixed, SizeMode::Fixed), |modes| {
                    let modes = modes.as_array().unwrap();
                    (
                        mode(modes[0].as_str().unwrap()),
                        mode(modes[1].as_str().unwrap()),
                    )
                });
        let mut engine = LayoutEngine::new(root.geometry.width, root.geometry.height);
        engine.add_node(&root, None);
        let root_id = root.id.clone();
        let mut child_ids = Vec::new();
        for child in case["children"].as_array().unwrap() {
            child_ids.push(build_child(&mut engine, child, root_id.clone()));
        }
        engine.nodes.get_mut(&root_id).unwrap().children = child_ids.clone();
        let result = run_layout(&mut engine, &[root_id], None);
        if let Some(wanted) = case.get("diagnostics").and_then(Value::as_array) {
            for diagnostic in wanted {
                let text = diagnostic.as_str().unwrap();
                let parts: Vec<&str> = text.split(':').collect();
                let (code, node_id, axis) = (parts[0], parts[1], parts[2]);
                assert!(
                    result
                        .diagnostics
                        .iter()
                        .any(|item| item.code.as_str() == code
                            && item.node_id.as_str() == node_id
                            && item.axis.as_str() == axis),
                    "{name}: missing diagnostic {text}; got {:?}",
                    result.diagnostics
                );
            }
        }
        for (id, expected) in case["expected"].as_object().unwrap() {
            let got = result.nodes.get(&Id::parse(id).unwrap()).unwrap().box_;
            let want: Vec<f32> = expected
                .as_array()
                .unwrap()
                .iter()
                .map(|value| value.as_f64().unwrap() as f32)
                .collect();
            assert!(
                (got.x - want[0]).abs() < 0.01
                    && (got.y - want[1]).abs() < 0.01
                    && (got.width - want[2]).abs() < 0.01
                    && (got.height - want[3]).abs() < 0.01,
                "{name}: {id} got ({}, {}, {}, {}), want {want:?}",
                got.x,
                got.y,
                got.width,
                got.height
            );
        }
    }
}

#[test]
fn changing_align_self_moves_the_item_in_a_dirty_run() {
    let mut engine = LayoutEngine::new(200.0, 80.0);
    let mut root = node("root");
    root.kind = NodeKind::Frame;
    root.geometry = Geometry {
        x: 0.0,
        y: 0.0,
        width: 200.0,
        height: 80.0,
        rotation: 0.0,
    };
    root.layout = Layout::Row {
        reverse: None,
        stacking: None,
        gap: 0.0,
        padding: Padding::default(),
        align: Alignment::Start,
        distribute: None,
        baseline: false,
        strokes_take_space: false,
    };
    root.size_mode = (SizeMode::Fixed, SizeMode::Fixed);
    let root_id = root.id.clone();
    engine.add_node(&root, None);
    let mut child = node("child");
    child.parent_id = Some(root_id.clone());
    child.geometry.height = 20.0;
    engine.add_node(&child, Some(root_id.clone()));
    engine.nodes.get_mut(&root_id).unwrap().children = vec![child.id.clone()];
    let first = run_layout(&mut engine, std::slice::from_ref(&root_id), None);
    assert_eq!(first.nodes[&child.id].box_.y, 0.0);
    child.align_self = Some(lh_core::layout_item::AlignSelf::End);
    engine.update_node(&child, Some(root_id.clone()));
    let second = run_layout(&mut engine, &[root_id], None);
    assert_eq!(second.nodes[&child.id].box_.y, 60.0);
}
