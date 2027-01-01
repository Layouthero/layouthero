//! Thin CLI for the N0-08 render spike. EXPERIMENTAL, NOT FOR PRODUCTION.

use lh_core::{Geometry, Id, Layout, Node, NodeKind, Padding, Paint, SizeMode};
use lh_layout::{LayoutEngine, run_layout};
use lh_render::{build_display_list, rasterize, to_png};
use std::env;
use std::fs;
use std::process;

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: lh-render <width> <out.png>");
        process::exit(2);
    }
    let width: f32 = args[1].parse().expect("width must be a number");
    let out_path = &args[2];

    let mut engine = LayoutEngine::new(width, 100.0);

    // Canonical M0 fixture: root column -> frames -> leaves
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
            width,
            height: 0.0,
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
        max: (100000.0, 100000.0),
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

    let mut doc = lh_core::Document {
        styles: Default::default(),
        manifest: lh_core::Manifest {
            site: None,
            format_version: lh_core::FORMAT_VERSION,
            document_id: Id::new(),
            project_id: Id::new(),
            title: "bench".into(),
            created_at: "0".into(),
            updated_at: "0".into(),
            pages: vec![lh_core::Page {
                web: None,
                modes: Default::default(),
                id: Id::new(),
                name: "p1".into(),
                nodes: vec![root],
                export_areas: Vec::new(),
                prototype: None,
                canvas_color: None,
                language: None,
                ordered_root_ids: vec![root_id.clone()],
                sections: Vec::new(),
                guides: Vec::new(),
            }],
            active_branch: None,
            revision: 1,
            artwork_theme: None,
            breakpoints: Vec::new(),
            language: None,
        },
        tokens: vec![],
        components: vec![],
        library: None,
        quality_reviews: None,
        fonts: Vec::new(),
        token_collections: Vec::new(),
        component_sets: Vec::new(),
        script_fonts: None,
        animated_pictures: None,
        export_presets: None,
    };

    let root_children: Vec<Id> = (0..10)
        .map(|i| Id::parse(&format!("frame-{i}")).unwrap())
        .collect();
    let mut all_leaves: Vec<Node> = Vec::new();
    let mut all_frames: Vec<Node> = Vec::new();

    for i in 0..10 {
        let fid = &root_children[i];
        let mut leaves = Vec::new();
        for j in 0..5 {
            let lid = Id::parse(&format!("leaf-{i}-{j}")).unwrap();
            let mode = match j % 3 {
                0 => SizeMode::Fixed,
                1 => SizeMode::Fill,
                _ => SizeMode::Hug,
            };
            leaves.push(Node {
                own_size: None,
                variant_tokens: std::collections::BTreeMap::new(),
                effect_style: None,
                style: None,
                modes_in_force: None,
                modes: Default::default(),
                link: None,
                id: lid.clone(),
                kind: NodeKind::Rect,
                name: format!("leaf-{i}-{j}"),
                parent_id: Some(fid.clone()),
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
                size_mode: (mode, SizeMode::Fixed),
                min: (0.0, 0.0),
                max: (100000.0, 100000.0),
                paint: lh_core::Paint::Solid {
                    r: 100,
                    g: 150,
                    b: 200,
                    a: 255,
                },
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
            });
        }
        let frame_node = Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: Default::default(),
            link: None,
            id: fid.clone(),
            kind: NodeKind::Frame,
            name: format!("frame-{i}"),
            parent_id: Some(root_id.clone()),
            children: leaves.iter().map(|l| l.id.clone()).collect(),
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
            max: (100000.0, 100000.0),
            paint: Paint::Solid {
                r: 200,
                g: 200,
                b: 200,
                a: 255,
            },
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
        all_leaves.extend(leaves);
        all_frames.push(frame_node);
    }

    let pages = &mut doc.manifest.pages[0];
    pages.nodes.extend(all_leaves);
    pages.nodes.extend(all_frames);
    pages.nodes.get_mut(0).unwrap().children = root_children;

    // Register all nodes with the layout engine.
    for n in &doc.manifest.pages[0].nodes {
        engine.add_node(n, n.parent_id.clone());
    }

    let result = run_layout(&mut engine, &[root_id], None);
    let items = build_display_list(&doc, &result);
    let raster = rasterize(&items, width as u32, 100u32);
    let png = to_png(raster);

    fs::write(out_path, &png).expect("write png");
    println!(
        "wrote {} bytes to {} (nodes={})",
        png.len(),
        out_path,
        doc.manifest.pages[0].nodes.len()
    );
}
