use lh_adapter::{OverflowSummary, run_responsive_oracle};
use lh_core::{
    Alignment, Document, Geometry, Id, Layout, Manifest, Node, NodeKind, Padding, Page, Paint,
    SizeMode, to_json, validate,
};
use lh_layout::{LayoutEngine, Overflow, run_layout};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;

fn make_node(
    id: &str,
    kind: NodeKind,
    parent_id: Option<&str>,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    layout: Layout,
    size_mode: (SizeMode, SizeMode),
) -> Node {
    Node {
        own_size: None,
        variant_tokens: std::collections::BTreeMap::new(),
        effect_style: None,
        style: None,
        modes_in_force: None,
        modes: Default::default(),
        id: Id::parse(id).unwrap(),
        kind,
        name: id.to_string(),
        parent_id: parent_id.map(|p| Id::parse(p).unwrap()),
        children: vec![],
        visible: true,
        locked: false,
        geometry: Geometry {
            x,
            y,
            width: w,
            height: h,
            rotation: 0.0,
        },
        layout,
        size_mode,
        min: (0.0, 0.0),
        max: (10000.0, 10000.0),
        paint: Paint::Solid {
            r: 240,
            g: 244,
            b: 252,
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
        link: None,
        accessibility: None,
        icon: None,
        baseline_grid: None,
        layout_grids: Vec::new(),
        fill_color_opacity: None,
        slot: None,
        guides: Vec::new(),
        export_settings: None,
        shape: None,
    }
}

fn build_oracle_document() -> Document {
    let mut root = make_node(
        "root",
        NodeKind::Frame,
        None,
        0.0,
        0.0,
        1440.0,
        900.0,
        Layout::Column {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 16.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );

    let mut header = make_node(
        "header-row",
        NodeKind::Frame,
        Some("root"),
        0.0,
        0.0,
        300.0,
        56.0,
        Layout::Row {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 12.0,
            padding: Padding {
                top: 8.0,
                right: 12.0,
                bottom: 8.0,
                left: 12.0,
            },
            align: Alignment::Justify,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Fixed),
    );

    let logo = make_node(
        "logo",
        NodeKind::Rect,
        Some("header-row"),
        0.0,
        0.0,
        80.0,
        32.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );

    let mut nav = make_node(
        "nav-fill",
        NodeKind::Frame,
        Some("header-row"),
        0.0,
        0.0,
        120.0,
        32.0,
        Layout::Row {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: Padding::default(),
            align: Alignment::End,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );
    nav.min = (60.0, 24.0);
    nav.max = (600.0, 48.0);

    let nav_item = make_node(
        "nav-item",
        NodeKind::Rect,
        Some("nav-fill"),
        0.0,
        0.0,
        48.0,
        24.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    nav.children = vec![nav_item.id.clone()];
    header.children = vec![logo.id.clone(), nav.id.clone()];

    let mut body = make_node(
        "body-row",
        NodeKind::Frame,
        Some("root"),
        0.0,
        0.0,
        400.0,
        240.0,
        Layout::Row {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 16.0,
            padding: Padding {
                top: 8.0,
                right: 8.0,
                bottom: 8.0,
                left: 8.0,
            },
            align: Alignment::Start,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );

    let mut sidebar = make_node(
        "sidebar-col",
        NodeKind::Frame,
        Some("body-row"),
        0.0,
        0.0,
        120.0,
        120.0,
        Layout::Column {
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
            align: Alignment::Center,
            distribute: None,
        },
        (SizeMode::Fixed, SizeMode::Hug),
    );
    let side_a = make_node(
        "side-a",
        NodeKind::Rect,
        Some("sidebar-col"),
        0.0,
        0.0,
        80.0,
        32.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    let side_b = make_node(
        "side-b",
        NodeKind::Rect,
        Some("sidebar-col"),
        0.0,
        0.0,
        80.0,
        32.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    sidebar.children = vec![side_a.id.clone(), side_b.id.clone()];

    let mut content = make_node(
        "content-col",
        NodeKind::Frame,
        Some("body-row"),
        0.0,
        0.0,
        200.0,
        120.0,
        Layout::Column {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );
    let card_1 = make_node(
        "card-1",
        NodeKind::Rect,
        Some("content-col"),
        0.0,
        0.0,
        140.0,
        44.0,
        Layout::None,
        (SizeMode::Fill, SizeMode::Fixed),
    );
    // Deliberately wider than 320px/390px content-col width (152 / 222) so mobile widths detect horizontal overflow.
    let overflow_probe = make_node(
        "overflow-probe",
        NodeKind::Rect,
        Some("content-col"),
        0.0,
        0.0,
        260.0,
        44.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    content.children = vec![card_1.id.clone(), overflow_probe.id.clone()];
    body.children = vec![sidebar.id.clone(), content.id.clone()];

    // Wrap section: exercises non-zero padding, min/max clamping, Fill water-filling on last line, and 4/2/1/1 line breaks across 320/390/768/1440.
    let mut wrap_section = make_node(
        "wrap-section",
        NodeKind::Frame,
        Some("root"),
        0.0,
        0.0,
        320.0,
        80.0,
        Layout::Wrap {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 12.0,
            row_gap: 10.0,
            padding: Padding {
                top: 8.0,
                right: 12.0,
                bottom: 8.0,
                left: 12.0,
            },
            align: Alignment::Start,
            distribute: None,
            align_content: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );
    let mut wrap_chip_1 = make_node(
        "wrap-chip-1",
        NodeKind::Rect,
        Some("wrap-section"),
        0.0,
        0.0,
        140.0,
        28.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    wrap_chip_1.min = (160.0, 28.0);

    let mut wrap_chip_2 = make_node(
        "wrap-chip-2",
        NodeKind::Rect,
        Some("wrap-section"),
        0.0,
        0.0,
        200.0,
        32.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    wrap_chip_2.max = (160.0, 100.0);

    let wrap_chip_3 = make_node(
        "wrap-chip-3",
        NodeKind::Rect,
        Some("wrap-section"),
        0.0,
        0.0,
        160.0,
        28.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );

    let mut wrap_chip_4 = make_node(
        "wrap-chip-4",
        NodeKind::Rect,
        Some("wrap-section"),
        0.0,
        0.0,
        80.0,
        28.0,
        Layout::None,
        (SizeMode::Fill, SizeMode::Fixed),
    );
    wrap_chip_4.min = (160.0, 28.0);
    wrap_chip_4.max = (300.0, 100.0);

    wrap_section.children = vec![
        wrap_chip_1.id.clone(),
        wrap_chip_2.id.clone(),
        wrap_chip_3.id.clone(),
        wrap_chip_4.id.clone(),
    ];

    // Grid section: 2-column uniform row-major grid with non-zero padding, nested Column -> Wrap card, and min/max clamping.
    let mut grid_section = make_node(
        "grid-section",
        NodeKind::Frame,
        Some("root"),
        0.0,
        0.0,
        320.0,
        120.0,
        Layout::Grid {
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            columns: 2,
            gap: 16.0,
            row_gap: 12.0,
            padding: Padding {
                top: 10.0,
                right: 8.0,
                bottom: 10.0,
                left: 8.0,
            },
            align: Alignment::Justify,
            column_tracks: None,
            row_tracks: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );

    let mut grid_card_1 = make_node(
        "grid-card-1",
        NodeKind::Frame,
        Some("grid-section"),
        0.0,
        0.0,
        140.0,
        60.0,
        Layout::Column {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 6.0,
            padding: Padding {
                top: 8.0,
                right: 8.0,
                bottom: 8.0,
                left: 8.0,
            },
            align: Alignment::Start,
            distribute: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );

    let mut grid_card_1_tags = make_node(
        "grid-card-1-tags",
        NodeKind::Frame,
        Some("grid-card-1"),
        0.0,
        0.0,
        120.0,
        30.0,
        Layout::Wrap {
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            row_gap: 6.0,
            padding: Padding {
                top: 4.0,
                right: 4.0,
                bottom: 4.0,
                left: 4.0,
            },
            align: Alignment::Start,
            distribute: None,
            align_content: None,
        },
        (SizeMode::Fill, SizeMode::Hug),
    );
    let tag_a = make_node(
        "tag-a",
        NodeKind::Rect,
        Some("grid-card-1-tags"),
        0.0,
        0.0,
        70.0,
        20.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    let tag_b = make_node(
        "tag-b",
        NodeKind::Rect,
        Some("grid-card-1-tags"),
        0.0,
        0.0,
        70.0,
        20.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    grid_card_1_tags.children = vec![tag_a.id.clone(), tag_b.id.clone()];
    grid_card_1.children = vec![grid_card_1_tags.id.clone()];

    let mut grid_card_2 = make_node(
        "grid-card-2",
        NodeKind::Rect,
        Some("grid-section"),
        0.0,
        0.0,
        80.0,
        44.0,
        Layout::None,
        (SizeMode::Fill, SizeMode::Fixed),
    );
    grid_card_2.min = (80.0, 44.0);
    grid_card_2.max = (250.0, 100.0);

    let mut grid_card_3 = make_node(
        "grid-card-3",
        NodeKind::Rect,
        Some("grid-section"),
        0.0,
        0.0,
        100.0,
        30.0,
        Layout::None,
        (SizeMode::Fixed, SizeMode::Fixed),
    );
    grid_card_3.min = (0.0, 36.0);

    grid_section.children = vec![
        grid_card_1.id.clone(),
        grid_card_2.id.clone(),
        grid_card_3.id.clone(),
    ];

    root.children = vec![
        header.id.clone(),
        body.id.clone(),
        wrap_section.id.clone(),
        grid_section.id.clone(),
    ];

    Document {
        styles: Default::default(),
        manifest: Manifest {
            site: None,
            format_version: lh_core::FORMAT_VERSION,
            document_id: Id::parse("c2-01-oracle-doc").unwrap(),
            project_id: Id::parse("c2-01-oracle-proj").unwrap(),
            title: "C2-01 Responsive Semantic Layout Oracle".to_string(),
            created_at: "2026-12-17T22:00:00Z".to_string(),
            updated_at: "2026-12-18T00:00:00Z".to_string(),
            pages: vec![Page {
                web: None,
                modes: Default::default(),
                id: Id::parse("page-main").unwrap(),
                name: "Main".to_string(),
                canvas_color: None,
                language: None,
                nodes: vec![
                    root,
                    header,
                    logo,
                    nav,
                    nav_item,
                    body,
                    sidebar,
                    side_a,
                    side_b,
                    content,
                    card_1,
                    overflow_probe,
                    wrap_section,
                    wrap_chip_1,
                    wrap_chip_2,
                    wrap_chip_3,
                    wrap_chip_4,
                    grid_section,
                    grid_card_1,
                    grid_card_1_tags,
                    tag_a,
                    tag_b,
                    grid_card_2,
                    grid_card_3,
                ],
                export_areas: Vec::new(),
                prototype: None,
                ordered_root_ids: vec![Id::parse("root").unwrap()],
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
    }
}

fn parse_overflow(label: &str) -> Overflow {
    match label {
        "None" => Overflow::None,
        "Horizontal" => Overflow::Horizontal,
        "Vertical" => Overflow::Vertical,
        "Both" => Overflow::Both,
        other => panic!("unexpected overflow label in expected file: {other}"),
    }
}

fn assert_expected_width(
    width: u32,
    actual: &lh_layout::LayoutResult,
    expected_root: &Value,
) -> usize {
    let tolerance = expected_root["toleranceCssPx"].as_f64().unwrap_or(0.01) as f32;
    let width_key = width.to_string();
    let expected_width = &expected_root["widths"][&width_key];
    let expected_nodes = expected_width["nodes"]
        .as_object()
        .expect("expected width nodes object");

    assert_eq!(
        actual.nodes.len(),
        expected_nodes.len(),
        "node count mismatch at width {width}"
    );

    for (node_id, exp) in expected_nodes {
        let id = Id::parse(node_id).unwrap();
        let got = actual
            .nodes
            .get(&id)
            .unwrap_or_else(|| panic!("missing node {node_id} at width {width}"));
        let ex = exp["x"].as_f64().unwrap() as f32;
        let ey = exp["y"].as_f64().unwrap() as f32;
        let ew = exp["width"].as_f64().unwrap() as f32;
        let eh = exp["height"].as_f64().unwrap() as f32;
        let eov = parse_overflow(exp["overflow"].as_str().unwrap());

        assert!(
            (got.box_.x - ex).abs() <= tolerance
                && (got.box_.y - ey).abs() <= tolerance
                && (got.box_.width - ew).abs() <= tolerance
                && (got.box_.height - eh).abs() <= tolerance,
            "geometry mismatch for '{node_id}' at width {width}: got {:?}, expected ({ex}, {ey}, {ew}, {eh})",
            got.box_
        );
        assert_eq!(
            got.overflow, eov,
            "overflow mismatch for '{node_id}' at width {width}: got {:?}, expected {:?}",
            got.overflow, eov
        );
    }

    expected_nodes.len()
}

fn main() {
    let doc = build_oracle_document();
    validate(&doc).expect("C2-01 oracle document must pass strict lh_core validation");

    let out_dir =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../docs/acceptance/evidence/C2-01");
    let expected_path = out_dir.join("layout-oracle.expected.json");
    let expected_raw = fs::read_to_string(&expected_path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", expected_path.display()));
    let expected_json: Value = serde_json::from_str(&expected_raw)
        .expect("layout-oracle.expected.json must be valid JSON");

    let oracle = run_responsive_oracle(&doc).expect("responsive oracle must succeed");

    let mut dirty_report = serde_json::Map::new();
    let roots = doc.manifest.pages[0].ordered_root_ids.clone();

    for &width in &[320u32, 390, 768, 1440] {
        let mut engine = LayoutEngine::new(width as f32, 1000.0);
        for node in &doc.manifest.pages[0].nodes {
            engine.add_node(node, node.parent_id.clone());
        }
        let full = run_layout(&mut engine, &roots, None);
        let checked_nodes = assert_expected_width(width, &full, &expected_json);
        let oracle_width_res = oracle.widths.get(&width).unwrap();
        assert_eq!(full.content_hash, oracle_width_res.content_hash);

        let clean_incremental = run_layout(&mut engine, &roots, Some(&HashSet::new()));
        assert_eq!(full.content_hash, clean_incremental.content_hash);
        assert_eq!(clean_incremental.affected_count, 0);

        // Incremental edit #1: modify `side-a` width 80 -> 64 inside fixed-width `sidebar-col` (Center align).
        let orig_side_a = doc.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id.as_str() == "side-a")
            .unwrap()
            .clone();
        let mut edited_side_a = orig_side_a.clone();
        edited_side_a.geometry.width = 64.0;
        engine.update_node(&edited_side_a, edited_side_a.parent_id.clone());
        let mut dirty_side_a = HashSet::new();
        dirty_side_a.insert(edited_side_a.id.clone());
        let side_a_inc = run_layout(&mut engine, &roots, Some(&dirty_side_a));
        assert_ne!(
            side_a_inc.content_hash, full.content_hash,
            "side-a incremental edit must actually modify layout hash at width {width}"
        );
        assert!(side_a_inc.affected_count < full.affected_count);

        let side_a_exp =
            &expected_json["incrementalEdits"]["sideAWidth64"][width.to_string()]["side-a"];
        let side_a_box = side_a_inc.nodes[&edited_side_a.id].box_;
        assert!((side_a_box.x - side_a_exp["x"].as_f64().unwrap() as f32).abs() <= 0.01);
        assert!((side_a_box.width - side_a_exp["width"].as_f64().unwrap() as f32).abs() <= 0.01);

        let mut fresh_side_a = LayoutEngine::new(width as f32, 1000.0);
        for node in &doc.manifest.pages[0].nodes {
            if node.id == edited_side_a.id {
                fresh_side_a.add_node(&edited_side_a, node.parent_id.clone());
            } else {
                fresh_side_a.add_node(node, node.parent_id.clone());
            }
        }
        let fresh_side_a_full = run_layout(&mut fresh_side_a, &roots, None);
        assert_eq!(side_a_inc.content_hash, fresh_side_a_full.content_hash);

        // Revert `side-a` back to original width 80 and confirm incremental restoration matches full hash.
        engine.update_node(&orig_side_a, orig_side_a.parent_id.clone());
        let reverted_side_a = run_layout(&mut engine, &roots, Some(&dirty_side_a));
        assert_eq!(reverted_side_a.content_hash, full.content_hash);

        // Incremental edit #2: modify `tag-a` width 70 -> 100 inside nested Wrap-in-Column-in-Grid (`grid-card-1-tags`).
        // At 390px this triggers a wrap line break (1 -> 2 lines) and shifts `grid-card-3` down while skipping header/body/wrap-section.
        let orig_tag_a = doc.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id.as_str() == "tag-a")
            .unwrap()
            .clone();
        let mut edited_tag_a = orig_tag_a.clone();
        edited_tag_a.geometry.width = 100.0;
        engine.update_node(&edited_tag_a, edited_tag_a.parent_id.clone());
        let mut dirty_tag_a = HashSet::new();
        dirty_tag_a.insert(edited_tag_a.id.clone());
        let tag_a_inc = run_layout(&mut engine, &roots, Some(&dirty_tag_a));
        assert_ne!(
            tag_a_inc.content_hash, full.content_hash,
            "tag-a incremental edit must actually modify layout hash at width {width}"
        );
        assert!(tag_a_inc.affected_count < full.affected_count);

        let tag_a_exp = expected_json["incrementalEdits"]["tagAWidth100"][width.to_string()]
            .as_object()
            .unwrap();
        for (nid, patch) in tag_a_exp {
            let b = tag_a_inc.nodes[&Id::parse(nid).unwrap()].box_;
            if let Some(ex) = patch.get("x").and_then(Value::as_f64) {
                assert!(
                    (b.x - ex as f32).abs() <= 0.01,
                    "width {width} {nid}.x mismatch: {} vs {ex}",
                    b.x
                );
            }
            if let Some(ey) = patch.get("y").and_then(Value::as_f64) {
                assert!(
                    (b.y - ey as f32).abs() <= 0.01,
                    "width {width} {nid}.y mismatch: {} vs {ey}",
                    b.y
                );
            }
            if let Some(ew) = patch.get("width").and_then(Value::as_f64) {
                assert!(
                    (b.width - ew as f32).abs() <= 0.01,
                    "width {width} {nid}.width mismatch: {} vs {ew}",
                    b.width
                );
            }
            if let Some(eh) = patch.get("height").and_then(Value::as_f64) {
                assert!(
                    (b.height - eh as f32).abs() <= 0.01,
                    "width {width} {nid}.height mismatch: {} vs {eh}",
                    b.height
                );
            }
        }

        let mut fresh_tag_a = LayoutEngine::new(width as f32, 1000.0);
        for node in &doc.manifest.pages[0].nodes {
            if node.id == edited_tag_a.id {
                fresh_tag_a.add_node(&edited_tag_a, node.parent_id.clone());
            } else {
                fresh_tag_a.add_node(node, node.parent_id.clone());
            }
        }
        let fresh_tag_a_full = run_layout(&mut fresh_tag_a, &roots, None);
        assert_eq!(tag_a_inc.content_hash, fresh_tag_a_full.content_hash);

        // Revert `tag-a` back to original width 70 and confirm restoration.
        engine.update_node(&orig_tag_a, orig_tag_a.parent_id.clone());
        let reverted_tag_a = run_layout(&mut engine, &roots, Some(&dirty_tag_a));
        assert_eq!(reverted_tag_a.content_hash, full.content_hash);

        // Overflow probe on Grid (Fixed height 60 < 92..110 content height -> Overflow::Vertical).
        let mut fixed_grid = doc.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id.as_str() == "grid-section")
            .unwrap()
            .clone();
        fixed_grid.size_mode = (SizeMode::Fill, SizeMode::Fixed);
        fixed_grid.geometry.height = 60.0;
        let mut overflow_engine = LayoutEngine::new(width as f32, 1000.0);
        for node in &doc.manifest.pages[0].nodes {
            if node.id == fixed_grid.id {
                overflow_engine.add_node(&fixed_grid, node.parent_id.clone());
            } else {
                overflow_engine.add_node(node, node.parent_id.clone());
            }
        }
        let grid_overflow_res = run_layout(&mut overflow_engine, &roots, None);
        assert_eq!(
            grid_overflow_res.nodes[&fixed_grid.id].overflow,
            Overflow::Vertical,
            "fixed-height grid probe must report vertical overflow at width {width}"
        );

        dirty_report.insert(
            width.to_string(),
            json!({
                "totalNodes": doc.manifest.pages[0].nodes.len(),
                "independentOracleCheckedNodes": checked_nodes,
                "independentOracleMatch": true,
                "fullAffectedCount": full.affected_count,
                "cleanIncrementalAffectedCount": clean_incremental.affected_count,
                "singleLeafIncrementalAffectedCount": side_a_inc.affected_count,
                "singleLeafDifferentialHashMatch": side_a_inc.content_hash == fresh_side_a_full.content_hash,
                "singleLeafMutatedHashChanged": side_a_inc.content_hash != full.content_hash,
                "singleLeafRevertHashMatch": reverted_side_a.content_hash == full.content_hash,
                "wrapInGridIncrementalAffectedCount": tag_a_inc.affected_count,
                "wrapInGridDifferentialHashMatch": tag_a_inc.content_hash == fresh_tag_a_full.content_hash,
                "wrapInGridMutatedHashChanged": tag_a_inc.content_hash != full.content_hash,
                "wrapInGridRevertHashMatch": reverted_tag_a.content_hash == full.content_hash,
                "fullHash": full.content_hash.to_string(),
                "sideAEditedHash": fresh_side_a_full.content_hash.to_string(),
                "tagAEditedHash": fresh_tag_a_full.content_hash.to_string(),
                "overflowSummary": OverflowSummary::from_layout_result(&full),
                "gridFixedHeightProbeOverflow": format!("{:?}", grid_overflow_res.nodes[&fixed_grid.id].overflow),
            }),
        );
    }

    fs::create_dir_all(&out_dir).unwrap();
    fs::write(
        out_dir.join("layout-oracle-fixture.json"),
        format!("{}\n", to_json(&doc).unwrap()),
    )
    .unwrap();
    fs::write(
        out_dir.join("layout-oracle.json"),
        format!("{}\n", serde_json::to_string_pretty(&oracle).unwrap()),
    )
    .unwrap();
    fs::write(
        out_dir.join("dirty-counts.json"),
        format!("{}\n", serde_json::to_string_pretty(&dirty_report).unwrap()),
    )
    .unwrap();

    println!(
        "Wrote and verified C2-01 evidence against independent expected oracle in {}",
        out_dir.display()
    );
}
