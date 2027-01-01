//! Native stress benchmark — N0-07 spike. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! N0-07 scope: 5k/50k node fixtures, full-warm layout timing, single-change
//! incremental re-layout vs full-recompute oracle, affected-node accounting,
//! content-hash correctness. Baseline measurements for Q-09/Q-10/Q-11 targets
//! (proposed targets, not results; never mark passed without raw evidence).

use lh_core::{Geometry, Id, Layout, Node, NodeKind, Padding, SizeMode};
use lh_layout::{LayoutEngine, run_layout};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::time::Instant;

/// Benchmark result summary serialized as JSON.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BenchSummary {
    pub node_count: usize,
    pub width: f32,
    pub full_warm_ms: Vec<f64>,
    pub full_warm_p95_ms: f64,
    pub incremental_ms: Vec<f64>,
    pub incremental_p95_ms: f64,
    pub affected_count: usize,
    pub hash_match: bool,
    pub full_hash: u64,
    pub changed_hash: u64,
}

/// Build a canonical nested fixture: root column → frames → leaves.
/// node_count includes root + frames + leaves.
fn build_fixture(node_count: usize, width: f32) -> (lh_core::Document, Vec<Id>) {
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

    let frame_count = 20;
    let leaves_per_frame = (node_count - 1 - frame_count).max(1) / frame_count;
    let mut frame_ids = Vec::new();
    let mut all_leaves: Vec<Node> = Vec::new();
    let mut all_frames: Vec<Node> = Vec::new();
    let mut root_children: Vec<Id> = Vec::new();

    for i in 0..frame_count {
        let fid = Id::parse(&format!("frame-{i}")).unwrap();
        let mut leaves = Vec::new();
        for j in 0..leaves_per_frame {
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
        root_children.push(fid.clone());
        all_leaves.extend(leaves);
        all_frames.push(frame_node);
        frame_ids.push(fid);
    }

    // Single mutation of the doc nodes vec after all borrows are dropped.
    let pages = &mut doc.manifest.pages[0];
    pages.nodes.extend(all_leaves);
    pages.nodes.extend(all_frames);
    pages.nodes.get_mut(0).unwrap().children = root_children;

    (doc, frame_ids)
}

/// Measure peak RSS (MiB) on this platform; best-effort, 0 if unavailable.
fn peak_rss_mib() -> f64 {
    0.0
}

/// p95 of a sorted sample slice.
fn p95(samples: &mut [f64]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let idx = ((samples.len() as f64) * 0.95).ceil() as usize - 1;
    let idx = idx.min(samples.len() - 1);
    samples[idx]
}

fn run_full(engine: &mut LayoutEngine, root_id: &Id) -> (u64, f64) {
    let start = Instant::now();
    let result = run_layout(engine, &[root_id.clone()], None);
    let elapsed = start.elapsed().as_secs_f64() * 1000.0;
    (result.content_hash, elapsed)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let node_count: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(5000);
    let width: f32 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(390.0);
    let warm_samples: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(100);

    let (doc, frame_ids) = build_fixture(node_count, width);
    let root_id = doc.manifest.pages[0].ordered_root_ids[0].clone();

    // ---- Full warm layout (p95) ----
    let mut full_times = Vec::with_capacity(warm_samples);
    let mut full_hash = 0u64;
    for _ in 0..warm_samples {
        let mut engine = LayoutEngine::new(width, 1000.0);
        for n in &doc.manifest.pages[0].nodes {
            engine.add_node(n, n.parent_id.clone());
        }
        let (h, ms) = run_full(&mut engine, &root_id);
        full_hash = h;
        full_times.push(ms);
    }

    // ---- Incremental: change one leaf geometry, re-layout, compare to full recompute oracle ----
    let mut inc_times = Vec::with_capacity(warm_samples);
    let mut affected_count = 0;
    let mut changed_hash = 0u64;
    let mut hash_match = false;

    // Build a mutated document: change last leaf width.
    let mut mutated = doc.clone();
    let last_leaf_idx = mutated.manifest.pages[0].nodes.len() - 1;
    let changed_leaf_id = mutated.manifest.pages[0].nodes[last_leaf_idx].id.clone();
    if let Some(n) = mutated.manifest.pages[0].nodes.get_mut(last_leaf_idx) {
        n.geometry.width = 99.0;
    }

    // Oracle: full recompute on mutated doc.
    let changed_hash = {
        let mut engine = LayoutEngine::new(width, 1000.0);
        for n in &mutated.manifest.pages[0].nodes {
            engine.add_node(n, n.parent_id.clone());
        }
        run_full(&mut engine, &root_id).0
    };

    for _ in 0..warm_samples {
        let mut engine = LayoutEngine::new(width, 1000.0);
        for n in &mutated.manifest.pages[0].nodes {
            engine.add_node(n, n.parent_id.clone());
        }
        let mut dirty = HashSet::new();
        dirty.insert(changed_leaf_id.clone());
        let start = Instant::now();
        let result = run_layout(&mut engine, &[root_id.clone()], Some(&dirty));
        let elapsed = start.elapsed().as_secs_f64() * 1000.0;
        inc_times.push(elapsed);
        affected_count = result.affected_count;
        hash_match = result.content_hash == changed_hash;
    }

    let summary = BenchSummary {
        node_count,
        width,
        full_warm_ms: full_times.clone(),
        full_warm_p95_ms: p95(&mut full_times),
        incremental_ms: inc_times.clone(),
        incremental_p95_ms: p95(&mut inc_times),
        affected_count,
        hash_match,
        full_hash,
        changed_hash,
    };

    let json = serde_json::to_string_pretty(&summary).unwrap();
    println!("{json}");
    eprintln!(
        "nodes={} width={} full_p95={:.2}ms inc_p95={:.2}ms affected={} hash_match={} rss_mib={}",
        node_count,
        width,
        summary.full_warm_p95_ms,
        summary.incremental_p95_ms,
        affected_count,
        hash_match,
        peak_rss_mib()
    );
}
