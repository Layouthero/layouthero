//! Thin CLI for the N0-05 layout spike. EXPERIMENTAL, NOT FOR PRODUCTION.

use lh_core::{Geometry, Id, Layout, Node, NodeKind, Padding, SizeMode};
use lh_layout::{LayoutEngine, run_layout};
use std::env;
use std::process;

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("usage: lh-layout <width>");
        process::exit(2);
    }
    let width: f32 = args[1].parse().expect("width must be a number");

    let mut engine = LayoutEngine::new(width, 100.0);

    // Build a 500-node canonical fixture: nested row/column frames with fixed/fill/hug leaves.
    let root_id = Id::parse("root").unwrap();
    let root = Node {
        own_size: None,
        variant_tokens: std::collections::BTreeMap::new(),
        effect_style: None,
        style: None,
        modes_in_force: None,
        modes: Default::default(),
        link: None,
        id: root_id.clone(),
        kind: NodeKind::Frame,
        name: "root".into(),
        parent_id: None,
        children: Vec::new(),
        visible: true,
        locked: false,
        geometry: Geometry {
            x: 0.0,
            y: 0.0,
            width: width,
            height: 100.0,
            rotation: 0.0,
        },
        layout: Layout::Column {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: Padding {
                top: 8.0,
                right: 8.0,
                bottom: 8.0,
                left: 8.0,
            },
            align: lh_core::Alignment::Start,
            distribute: None,
        },
        size_mode: (SizeMode::Fill, SizeMode::Fill),
        min: (0.0, 0.0),
        max: (10000.0, 10000.0),
        paint: lh_core::Paint::None,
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
        grid_cell: None,
        stack_order: None,
        align_self: None,
        margin: None,
        keeps_space: None,
        size_rel: None,
        width_overrides: Vec::new(),
        opacity: None,
        clip_content: None,
        element: None,
        accessibility: None,
        icon: None,
        baseline_grid: None,
        layout_grids: Vec::new(),
        fill_color_opacity: None,
        slot: None,
        guides: Vec::new(),
        export_settings: None,
        shape: None,
    };
    engine.add_node(&root, None);

    let mut child_ids = Vec::new();
    for i in 0..20 {
        let frame_id = Id::parse(&format!("frame-{i}")).unwrap();
        let frame = Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: Default::default(),
            link: None,
            id: frame_id.clone(),
            kind: NodeKind::Frame,
            name: format!("frame-{i}"),
            parent_id: Some(root_id.clone()),
            children: Vec::new(),
            visible: true,
            locked: false,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: width - 16.0,
                height: 0.0,
                rotation: 0.0,
            },
            layout: Layout::Row {
                reverse: None,
                stacking: None,
                baseline: false,
                strokes_take_space: false,
                gap: 6.0,
                padding: Padding {
                    top: 4.0,
                    right: 4.0,
                    bottom: 4.0,
                    left: 4.0,
                },
                align: lh_core::Alignment::Start,
                distribute: None,
            },
            size_mode: (SizeMode::Fill, SizeMode::Hug),
            min: (0.0, 0.0),
            max: (10000.0, 10000.0),
            paint: lh_core::Paint::None,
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
            grid_cell: None,
            stack_order: None,
            align_self: None,
            margin: None,
            keeps_space: None,
            size_rel: None,
            width_overrides: Vec::new(),
            opacity: None,
            clip_content: None,
            element: None,
            accessibility: None,
            icon: None,
            baseline_grid: None,
            layout_grids: Vec::new(),
            fill_color_opacity: None,
            slot: None,
            guides: Vec::new(),
            export_settings: None,
            shape: None,
        };
        engine.add_node(&frame, Some(root_id.clone()));
        // add to root children
        if let Some(n) = engine.nodes.get_mut(&root_id) {
            n.children.push(frame_id.clone());
        }

        // 25 leaves per frame (500 total)
        for j in 0..25 {
            let leaf_id = Id::parse(&format!("leaf-{i}-{j}")).unwrap();
            let mode = if j % 3 == 0 {
                SizeMode::Fixed
            } else if j % 3 == 1 {
                SizeMode::Fill
            } else {
                SizeMode::Hug
            };
            let leaf = Node {
                own_size: None,
                variant_tokens: std::collections::BTreeMap::new(),
                effect_style: None,
                style: None,
                modes_in_force: None,
                modes: Default::default(),
                link: None,
                id: leaf_id.clone(),
                kind: NodeKind::Rect,
                name: format!("leaf-{i}-{j}"),
                parent_id: Some(frame_id.clone()),
                children: Vec::new(),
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
                size_mode: (mode, SizeMode::Fixed),
                min: (0.0, 0.0),
                max: (10000.0, 10000.0),
                paint: lh_core::Paint::None,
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
                grid_cell: None,
                stack_order: None,
                align_self: None,
                margin: None,
                keeps_space: None,
                size_rel: None,
                width_overrides: Vec::new(),
                opacity: None,
                clip_content: None,
                element: None,
                accessibility: None,
                icon: None,
                baseline_grid: None,
                layout_grids: Vec::new(),
                fill_color_opacity: None,
                slot: None,
                guides: Vec::new(),
                export_settings: None,
                shape: None,
            };
            engine.add_node(&leaf, Some(frame_id.clone()));
            if let Some(n) = engine.nodes.get_mut(&frame_id) {
                n.children.push(leaf_id.clone());
            }
        }
        child_ids.push(frame_id);
    }

    let result = run_layout(&mut engine, &[root_id.clone()], None);
    println!(
        "width={} nodes={} affected={} hash={:x}",
        width,
        result.nodes.len(),
        result.affected_count,
        result.content_hash
    );
    // print root box
    if let Some(r) = result.nodes.get(&root_id) {
        println!(
            "root box: x={:.2} y={:.2} w={:.2} h={:.2} overflow={:?}",
            r.box_.x, r.box_.y, r.box_.width, r.box_.height, r.overflow
        );
    }
}
