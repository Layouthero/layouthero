//! Renderer/layout adapter — M1-04 & M2-01/C2-01. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! Combines lh-layout (deterministic semantic layout) and lh-render (CPU
//! rasterizer) into a single headless rendering pipeline:
//! document → layout → display list → RGBA buffer → PNG.
//! Also provides the M2-01/C2-01 responsive layout oracle across 320/390/768/1440 widths
//! with overflow diagnostics and differential full vs incremental recompute counts.

#[cfg(test)]
mod image_layer_tests;
pub mod outline_commands;
#[cfg(test)]
mod outline_picture_tests;
mod picture_tests;
mod projection;
#[cfg(test)]
mod shapes_tests;
mod vector;
#[cfg(test)]
mod vector_tests;

#[cfg(target_arch = "wasm32")]
mod wasm_host;

pub use projection::{
    Diagnostic, GEOMETRY_TOLERANCE_CSS_PX, ProjectionProfile, ProjectionSession, RenderRegion,
    Scene, SceneBox, SceneNode, drawn_sizes, withhold,
};
pub use vector::{
    Fill, Loss, Mask, Node, Pen, Source, VectorOptions, VectorScene, vector_json, vector_scene,
};

use flate2::{Compression, write::ZlibEncoder};
use lh_core::{
    Document, Id, effective_artwork_theme, resolve_node_layout, resolve_node_typography,
};
use lh_layout::{LayoutEngine, LayoutResult, Overflow, run_layout};
use lh_render::{DisplayItem, Rasterizer, build_display_list, hit_test, rasterize, to_png};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use thiserror::Error;

/// `bytes` as a zlib stream, for the streams of a PDF file. The engine packs them itself, so the
/// same design is the same file in every program.
#[must_use]
pub fn deflate(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut packed = ZlibEncoder::new(Vec::new(), Compression::default());
    // Writing into a vector does not fail.
    let _ = packed.write_all(bytes);
    packed.finish().unwrap_or_default()
}

/// Errors from the adapter layer.
#[derive(Debug, Error)]
pub enum AdapterError {
    #[error("layout: {0}")]
    Layout(String),
    #[error("no root nodes found in document")]
    NoRootNodes,
    #[error("io: {0}")]
    Io(String),
    #[error("session disposed")]
    Disposed,
    #[error("invalid viewport: {0}")]
    InvalidViewport(String),
    #[error("document: {0}")]
    Document(String),
}

/// Overflow summary for a document at a specific viewport.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverflowSummary {
    /// Nodes with horizontal overflow.
    pub horizontal: Vec<Id>,
    /// Nodes with vertical overflow.
    pub vertical: Vec<Id>,
    /// Nodes with both horizontal and vertical overflow.
    pub both: Vec<Id>,
    /// Total nodes with any overflow.
    pub total_overflow_count: usize,
}

impl OverflowSummary {
    /// Create from a layout result.
    pub fn from_layout_result(result: &LayoutResult) -> Self {
        let mut horizontal = Vec::new();
        let mut vertical = Vec::new();
        let mut both = Vec::new();

        for (id, node) in &result.nodes {
            match node.overflow {
                Overflow::Horizontal => horizontal.push(id.clone()),
                Overflow::Vertical => vertical.push(id.clone()),
                Overflow::Both => both.push(id.clone()),
                Overflow::None => {}
            }
        }

        let total_overflow_count = horizontal.len() + vertical.len() + both.len();
        Self {
            horizontal,
            vertical,
            both,
            total_overflow_count,
        }
    }
}

/// Result of rendering a document: layout result + rasterizer + display items + overflow summary.
pub struct RenderResult {
    pub layout: lh_layout::LayoutResult,
    pub rasterizer: Rasterizer,
    pub items: Vec<DisplayItem>,
    pub overflow_summary: OverflowSummary,
}

/// Responsive layout oracle output across standard widths (320, 390, 768, 1440).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResponsiveOracleResult {
    /// Layout results at each viewport width.
    pub widths: BTreeMap<u32, LayoutResult>,
    /// Overflow summaries at each width.
    pub overflow_summaries: BTreeMap<u32, OverflowSummary>,
    /// Content hashes verifying deterministic results across full and incremental runs.
    pub content_hashes: BTreeMap<u32, u64>,
    /// Full recompute node counts per width.
    pub full_counts: BTreeMap<u32, usize>,
    /// Clean incremental recompute counts (empty dirty set) per width.
    pub dirty_counts: BTreeMap<u32, usize>,
}

/// Run the responsive layout oracle at standard widths (320, 390, 768, 1440).
pub fn run_responsive_oracle(doc: &Document) -> Result<ResponsiveOracleResult, AdapterError> {
    const WIDTHS: [u32; 4] = [320, 390, 768, 1440];
    let mut widths = BTreeMap::new();
    let mut overflow_summaries = BTreeMap::new();
    let mut content_hashes = BTreeMap::new();
    let mut full_counts = BTreeMap::new();
    let mut dirty_counts = BTreeMap::new();

    let roots: Vec<Id> = doc
        .manifest
        .pages
        .iter()
        .flat_map(|p| p.ordered_root_ids.clone())
        .collect();
    if roots.is_empty() {
        return Err(AdapterError::NoRootNodes);
    }

    let artwork_theme = effective_artwork_theme(doc);
    let bound = lh_core::with_bound_values(doc);
    let doc: &Document = &bound;
    for &width in &WIDTHS {
        let mut engine = LayoutEngine::new(width as f32, 1000.0);
        engine.set_breakpoints(&doc.manifest.breakpoints);
        for page in &doc.manifest.pages {
            let language = page
                .language
                .as_deref()
                .or(doc.manifest.language.as_deref());
            for node in &page.nodes {
                engine.set_language(&node.id, language);
                let mut resolved_node = node.clone();
                resolved_node.layout = resolve_node_layout(doc, node, artwork_theme);
                if let Some(typography) = resolve_node_typography(doc, node, artwork_theme)
                    && let Some(body) = resolved_node.text.as_mut()
                {
                    body.font_size = typography.font_size;
                    engine.set_token_text(
                        &node.id,
                        Some((typography.line_height, typography.letter_spacing)),
                    );
                }
                engine.add_node(&resolved_node, node.parent_id.clone());
            }
        }

        let full_layout = run_layout(&mut engine, &roots, None);
        let content_hash = full_layout.content_hash;
        let full_count = full_layout.affected_count;

        let incremental_layout = run_layout(&mut engine, &roots, Some(&HashSet::new()));
        assert_eq!(
            full_layout.content_hash, incremental_layout.content_hash,
            "Full and incremental recompute must produce identical content hashes at width {width}"
        );

        let overflow_summary = OverflowSummary::from_layout_result(&full_layout);

        widths.insert(width, full_layout);
        overflow_summaries.insert(width, overflow_summary);
        content_hashes.insert(width, content_hash);
        full_counts.insert(width, full_count);
        dirty_counts.insert(width, incremental_layout.affected_count);
    }

    Ok(ResponsiveOracleResult {
        widths,
        overflow_summaries,
        content_hashes,
        full_counts,
        dirty_counts,
    })
}

/// Render a document to a headless RGBA buffer.
pub fn render_document(
    doc: &Document,
    width: f32,
    height: f32,
) -> Result<RenderResult, AdapterError> {
    let roots: Vec<Id> = doc
        .manifest
        .pages
        .iter()
        .flat_map(|p| p.ordered_root_ids.clone())
        .collect();
    if roots.is_empty() {
        return Err(AdapterError::NoRootNodes);
    }

    let mut engine = LayoutEngine::new(width, height);
    engine.set_breakpoints(&doc.manifest.breakpoints);
    for page in &doc.manifest.pages {
        let language = page
            .language
            .as_deref()
            .or(doc.manifest.language.as_deref());
        for node in &page.nodes {
            engine.set_language(&node.id, language);
            engine.add_node(node, node.parent_id.clone());
        }
    }

    let layout = run_layout(&mut engine, &roots, None);
    let overflow_summary = OverflowSummary::from_layout_result(&layout);
    let items = build_display_list(doc, &layout);
    let rasterizer = rasterize(&items, width as u32, height as u32);

    Ok(RenderResult {
        layout,
        rasterizer,
        items,
        overflow_summary,
    })
}

/// Render a document to PNG bytes.
pub fn render_document_to_png(
    doc: &Document,
    width: f32,
    height: f32,
) -> Result<Vec<u8>, AdapterError> {
    let result = render_document(doc, width, height)?;
    Ok(to_png(result.rasterizer))
}

/// Hit test a rendered document: return topmost item id at (px, py).
pub fn hit_test_document(
    doc: &Document,
    width: f32,
    height: f32,
    px: f32,
    py: f32,
) -> Result<Option<Id>, AdapterError> {
    let result = render_document(doc, width, height)?;
    Ok(hit_test(&result.items, px, py))
}

/// Convenience: render the first page's roots at a given width with auto height.
pub fn render_first_page(doc: &Document, width: f32) -> Result<RenderResult, AdapterError> {
    let page = doc
        .manifest
        .pages
        .first()
        .ok_or(AdapterError::NoRootNodes)?;
    if page.ordered_root_ids.is_empty() {
        return Err(AdapterError::NoRootNodes);
    }
    let roots = page.ordered_root_ids.clone();
    let mut engine = LayoutEngine::new(width, 1000.0);
    engine.set_breakpoints(&doc.manifest.breakpoints);
    for node in &page.nodes {
        engine.add_node(node, node.parent_id.clone());
    }
    let layout = run_layout(&mut engine, &roots, None);
    let overflow_summary = OverflowSummary::from_layout_result(&layout);
    let items = build_display_list(doc, &layout);
    let rasterizer = rasterize(&items, width as u32, 1000u32);
    Ok(RenderResult {
        layout,
        rasterizer,
        items,
        overflow_summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::fixtures;
    use lh_core::{
        Alignment, Geometry, Layout, Manifest, Node, NodeKind, Padding, Page, Paint, SizeMode,
    };

    #[test]
    fn render_minimal_fixture() {
        let doc = fixtures::minimal();
        let result = render_document(&doc, 800.0, 600.0).unwrap();
        assert_eq!(result.layout.nodes.len(), 1);
        let root = result
            .layout
            .nodes
            .get(&Id::parse("root").unwrap())
            .unwrap();
        assert!((root.box_.width - 800.0).abs() < 0.01);
        assert!((root.box_.height - 600.0).abs() < 0.01);
        assert_eq!(result.overflow_summary.total_overflow_count, 0);
    }

    #[test]
    fn render_standard_fixture() {
        let doc = fixtures::standard();
        let result = render_document(&doc, 390.0, 800.0).unwrap();
        assert_eq!(result.layout.nodes.len(), 6);
        let root = result
            .layout
            .nodes
            .get(&Id::parse("root").unwrap())
            .unwrap();
        assert!((root.box_.width - 390.0).abs() < 0.01);
        assert!((root.box_.height - 800.0).abs() < 0.01);
        let header = result
            .layout
            .nodes
            .get(&Id::parse("frame-1").unwrap())
            .unwrap();
        assert!((header.box_.width - 374.0).abs() < 0.01);
        assert!((header.box_.x - 8.0).abs() < 0.01);
        assert_eq!(result.overflow_summary.total_overflow_count, 0);
    }

    #[test]
    fn render_complex_fixture_two_pages() {
        let doc = fixtures::complex();
        let result = render_document(&doc, 1200.0, 800.0).unwrap();
        assert_eq!(result.layout.nodes.len(), 8);
        assert_eq!(result.overflow_summary.total_overflow_count, 0);
    }

    #[test]
    fn render_to_png_produces_valid_png() {
        let doc = fixtures::minimal();
        let png = render_document_to_png(&doc, 100.0, 100.0).unwrap();
        assert!(png.len() > 8);
        assert_eq!(&png[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
    }

    #[test]
    fn hit_test_on_rendered_document() {
        let doc = fixtures::standard();
        let result = render_document(&doc, 390.0, 800.0).unwrap();
        let hit = hit_test(&result.items, 10.0, 200.0);
        assert_eq!(hit, Some(Id::parse("root").unwrap()));
    }

    #[test]
    fn hit_test_document_convenience() {
        let doc = fixtures::minimal();
        let hit = hit_test_document(&doc, 100.0, 100.0, 50.0, 50.0).unwrap();
        assert_eq!(hit, Some(Id::parse("root").unwrap()));
    }

    #[test]
    fn no_root_nodes_returns_error() {
        let doc = Document {
            styles: Default::default(),
            manifest: Manifest {
                site: None,
                format_version: lh_core::FORMAT_VERSION,
                document_id: Id::new(),
                project_id: Id::new(),
                title: "Empty".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                pages: vec![Page {
                    web: None,
                    modes: Default::default(),
                    id: Id::new(),
                    name: "Empty".to_string(),
                    nodes: vec![],
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    ordered_root_ids: vec![],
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
        let err = match render_document(&doc, 100.0, 100.0) {
            Err(e) => e,
            Ok(_) => panic!("expected AdapterError::NoRootNodes"),
        };
        assert!(matches!(err, AdapterError::NoRootNodes));
    }

    #[test]
    fn overflow_summary_detects_horizontal() {
        let mut doc = fixtures::minimal();
        let page = &mut doc.manifest.pages[0];
        let root_id = Id::parse("root").unwrap();

        let mut root_node = page.nodes[0].clone();
        root_node.layout = Layout::Row {
            reverse: None,
            stacking: None,
            gap: 0.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        };
        root_node.size_mode = (SizeMode::Fixed, SizeMode::Fixed);
        root_node.geometry.width = 100.0;
        root_node.geometry.height = 50.0;
        root_node.children = vec![Id::parse("c1").unwrap(), Id::parse("c2").unwrap()];
        page.nodes[0] = root_node;

        for cid in ["c1", "c2"] {
            page.nodes.push(Node {
                own_size: None,
                variant_tokens: std::collections::BTreeMap::new(),
                effect_style: None,
                style: None,
                modes_in_force: None,
                modes: Default::default(),
                id: Id::parse(cid).unwrap(),
                kind: NodeKind::Rect,
                name: cid.to_string(),
                parent_id: Some(root_id.clone()),
                children: vec![],
                visible: true,
                locked: false,
                geometry: Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 80.0,
                    height: 30.0,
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
            });
        }

        let result = render_document(&doc, 200.0, 100.0).unwrap();
        assert_eq!(result.overflow_summary.horizontal, vec![root_id]);
        assert_eq!(result.overflow_summary.total_overflow_count, 1);
    }

    #[test]
    fn responsive_oracle_runs_at_standard_widths() {
        let doc = fixtures::standard();
        let oracle = run_responsive_oracle(&doc).unwrap();
        assert_eq!(oracle.widths.len(), 4);
        assert!(oracle.widths.contains_key(&320));
        assert!(oracle.widths.contains_key(&390));
        assert!(oracle.widths.contains_key(&768));
        assert!(oracle.widths.contains_key(&1440));
        for (&w, &full_count) in &oracle.full_counts {
            assert!(full_count >= 6);
            assert_eq!(oracle.dirty_counts[&w], 0);
        }
    }

    #[test]
    fn responsive_oracle_differential_single_leaf_dirty_count() {
        let doc = fixtures::complex();
        let roots: Vec<Id> = doc
            .manifest
            .pages
            .iter()
            .flat_map(|p| p.ordered_root_ids.clone())
            .collect();

        for &width in &[320.0, 390.0, 768.0, 1440.0] {
            let mut engine = LayoutEngine::new(width, 1000.0);
            for page in &doc.manifest.pages {
                for node in &page.nodes {
                    engine.add_node(node, node.parent_id.clone());
                }
            }
            let full = run_layout(&mut engine, &roots, None);
            assert_eq!(full.affected_count, 8);

            // Edit a single leaf on page 2 and verify incremental layout skips page 1!
            let mut leaf = doc.manifest.pages[1].nodes[1].clone();
            leaf.geometry.width += 25.0;
            engine.update_node(&leaf, leaf.parent_id.clone());
            let mut dirty = HashSet::new();
            dirty.insert(leaf.id.clone());
            let incremental = run_layout(&mut engine, &roots, Some(&dirty));

            let mut fresh = LayoutEngine::new(width, 1000.0);
            for page in &doc.manifest.pages {
                for node in &page.nodes {
                    if node.id == leaf.id {
                        fresh.add_node(&leaf, node.parent_id.clone());
                    } else {
                        fresh.add_node(node, node.parent_id.clone());
                    }
                }
            }
            let fresh_full = run_layout(&mut fresh, &roots, None);

            assert_eq!(incremental.content_hash, fresh_full.content_hash);
            assert!(incremental.affected_count < fresh_full.affected_count);
        }
    }

    #[test]
    fn responsive_oracle_wrap_grid_four_widths_and_incremental_parity() {
        let mut doc = fixtures::minimal();
        let page = &mut doc.manifest.pages[0];
        let mut root = page.nodes[0].clone();
        root.layout = Layout::Column {
            reverse: None,
            stacking: None,
            gap: 12.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        };
        root.size_mode = (SizeMode::Fill, SizeMode::Hug);
        root.children = vec![Id::parse("wrap-1").unwrap(), Id::parse("grid-1").unwrap()];
        page.nodes[0] = root;

        let make_box =
            |id: &str, parent: &str, w: f32, h: f32, layout: Layout, sm: (SizeMode, SizeMode)| {
                Node {
                    own_size: None,
                    variant_tokens: std::collections::BTreeMap::new(),
                    effect_style: None,
                    style: None,
                    modes_in_force: None,
                    modes: Default::default(),
                    id: Id::parse(id).unwrap(),
                    kind: if matches!(layout, Layout::None) {
                        NodeKind::Rect
                    } else {
                        NodeKind::Frame
                    },
                    name: id.to_string(),
                    parent_id: Some(Id::parse(parent).unwrap()),
                    children: vec![],
                    visible: true,
                    locked: false,
                    geometry: Geometry {
                        x: 0.0,
                        y: 0.0,
                        width: w,
                        height: h,
                        rotation: 0.0,
                    },
                    layout,
                    size_mode: sm,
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
            };

        let mut wrap = make_box(
            "wrap-1",
            "root",
            300.0,
            40.0,
            Layout::Wrap {
                reverse: None,
                stacking: None,
                baseline: false,
                strokes_take_space: false,
                gap: 20.0,
                row_gap: 10.0,
                padding: Padding::default(),
                align: Alignment::Start,
                distribute: None,
                align_content: None,
            },
            (SizeMode::Fill, SizeMode::Hug),
        );
        wrap.children = vec![
            Id::parse("w1").unwrap(),
            Id::parse("w2").unwrap(),
            Id::parse("w3").unwrap(),
        ];
        let w1 = make_box(
            "w1",
            "wrap-1",
            180.0,
            20.0,
            Layout::None,
            (SizeMode::Fixed, SizeMode::Fixed),
        );
        let w2 = make_box(
            "w2",
            "wrap-1",
            180.0,
            20.0,
            Layout::None,
            (SizeMode::Fixed, SizeMode::Fixed),
        );
        let w3 = make_box(
            "w3",
            "wrap-1",
            180.0,
            20.0,
            Layout::None,
            (SizeMode::Fixed, SizeMode::Fixed),
        );

        let mut grid = make_box(
            "grid-1",
            "root",
            300.0,
            40.0,
            Layout::Grid {
                stacking: None,
                baseline: false,
                strokes_take_space: false,
                columns: 2,
                gap: 16.0,
                row_gap: 8.0,
                padding: Padding::default(),
                align: Alignment::Justify,
                column_tracks: None,
                row_tracks: None,
            },
            (SizeMode::Fill, SizeMode::Hug),
        );
        grid.children = vec![Id::parse("g1").unwrap(), Id::parse("g2").unwrap()];
        let g1 = make_box(
            "g1",
            "grid-1",
            40.0,
            24.0,
            Layout::None,
            (SizeMode::Fixed, SizeMode::Fixed),
        );
        let g2 = make_box(
            "g2",
            "grid-1",
            40.0,
            24.0,
            Layout::None,
            (SizeMode::Fixed, SizeMode::Fixed),
        );

        page.nodes.extend([wrap, w1, w2, w3, grid, g1, g2]);

        let oracle = run_responsive_oracle(&doc).unwrap();
        assert_eq!(oracle.widths.len(), 4);
        assert_eq!(oracle.dirty_counts[&320], 0);
        assert_eq!(oracle.dirty_counts[&390], 0);
        assert_eq!(oracle.dirty_counts[&768], 0);
        assert_eq!(oracle.dirty_counts[&1440], 0);

        // 320px: 3 lines = 80, 390px: 2 lines = 50, 768px & 1440px: 1 line = 20
        let wrap_id = Id::parse("wrap-1").unwrap();
        assert!((oracle.widths[&320].nodes[&wrap_id].box_.height - 80.0).abs() < 0.01);
        assert!((oracle.widths[&390].nodes[&wrap_id].box_.height - 50.0).abs() < 0.01);
        assert!((oracle.widths[&768].nodes[&wrap_id].box_.height - 20.0).abs() < 0.01);
        assert!((oracle.widths[&1440].nodes[&wrap_id].box_.height - 20.0).abs() < 0.01);
    }

    #[test]
    fn m2_01_pf01_fixture_matches_exact_geometry_and_native_hash() {
        let fixture_raw = include_str!(
            "../../../../docs/production-plan/evidence/M2-01-PF01/nested-fill-fixture.json"
        );
        let expected_raw = include_str!(
            "../../../../docs/production-plan/evidence/M2-01-PF01/nested-fill.expected.json"
        );
        let doc: Document = lh_core::from_json(fixture_raw).unwrap();
        lh_core::validate(&doc).unwrap();
        let expected: serde_json::Value = serde_json::from_str(expected_raw).unwrap();
        let tol = expected["toleranceCssPx"].as_f64().unwrap() as f32;
        let viewport_height = expected["viewportHeight"].as_f64().unwrap() as f32;

        for width in [320u32, 390, 768, 1440] {
            let session = ProjectionSession::open(&doc, width as f32, viewport_height).unwrap();
            let scene = session.scene().unwrap();
            let width_key = width.to_string();
            let exp_width = &expected["widths"][&width_key];
            assert_eq!(
                scene.layout_content_hash,
                exp_width["layoutContentHash"].as_str().unwrap(),
                "native hash mismatch at width {width}"
            );
            for (nid, exp_box) in exp_width["nodes"].as_object().unwrap() {
                let got = scene
                    .nodes
                    .iter()
                    .find(|node| node.id == *nid)
                    .unwrap_or_else(|| panic!("missing node {nid} at width {width}"));
                for (field, actual, expected_key) in [
                    ("x", got.x, "x"),
                    ("y", got.y, "y"),
                    ("width", got.width, "width"),
                    ("height", got.height, "height"),
                ] {
                    let expected_value = exp_box[expected_key].as_f64().unwrap() as f32;
                    assert!(
                        (actual - expected_value).abs() <= tol,
                        "width {width} node {nid} {field}: got {actual}, expected {expected_value}"
                    );
                }
            }
        }
    }

    #[test]
    fn c2_01_fixture_matches_independent_expected_oracle_incremental_and_overflow() {
        let fixture_raw =
            include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle-fixture.json");
        let expected_raw =
            include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle.expected.json");
        let doc: Document = lh_core::from_json(fixture_raw).unwrap();
        lh_core::validate(&doc).unwrap();
        let expected: serde_json::Value = serde_json::from_str(expected_raw).unwrap();
        let tol = expected["toleranceCssPx"].as_f64().unwrap() as f32;

        let oracle = run_responsive_oracle(&doc).unwrap();
        assert_eq!(oracle.widths.len(), 4);

        let roots = doc.manifest.pages[0].ordered_root_ids.clone();
        for &width in &[320u32, 390, 768, 1440] {
            let width_key = width.to_string();
            let actual = &oracle.widths[&width];
            let exp_nodes = expected["widths"][&width_key]["nodes"].as_object().unwrap();
            assert_eq!(actual.nodes.len(), exp_nodes.len());

            for (nid, exp_box) in exp_nodes {
                let id = Id::parse(nid).unwrap();
                let got = &actual.nodes[&id];
                let ex = exp_box["x"].as_f64().unwrap() as f32;
                let ey = exp_box["y"].as_f64().unwrap() as f32;
                let ew = exp_box["width"].as_f64().unwrap() as f32;
                let eh = exp_box["height"].as_f64().unwrap() as f32;
                assert!(
                    (got.box_.x - ex).abs() <= tol
                        && (got.box_.y - ey).abs() <= tol
                        && (got.box_.width - ew).abs() <= tol
                        && (got.box_.height - eh).abs() <= tol,
                    "width {width} node {nid} mismatch: got {:?}, expected ({ex}, {ey}, {ew}, {eh})",
                    got.box_
                );
                let exp_ov = match exp_box["overflow"].as_str().unwrap() {
                    "None" => Overflow::None,
                    "Horizontal" => Overflow::Horizontal,
                    "Vertical" => Overflow::Vertical,
                    "Both" => Overflow::Both,
                    other => panic!("unexpected overflow {other}"),
                };
                assert_eq!(got.overflow, exp_ov, "width {width} node {nid} overflow");
            }

            // Differential incremental test with actual mutation (`tag-a` width 70 -> 100 inside Wrap-in-Grid).
            let mut engine = LayoutEngine::new(width as f32, 1000.0);
            for node in &doc.manifest.pages[0].nodes {
                engine.add_node(node, node.parent_id.clone());
            }
            let full = run_layout(&mut engine, &roots, None);
            assert_eq!(full.content_hash, actual.content_hash);
            assert_eq!(full.affected_count, 24);

            let mut edited_tag_a = doc.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id.as_str() == "tag-a")
                .unwrap()
                .clone();
            edited_tag_a.geometry.width = 100.0;
            engine.update_node(&edited_tag_a, edited_tag_a.parent_id.clone());
            let mut dirty = HashSet::new();
            dirty.insert(edited_tag_a.id.clone());
            let inc = run_layout(&mut engine, &roots, Some(&dirty));

            assert_ne!(inc.content_hash, full.content_hash);
            assert!(inc.affected_count > 0 && inc.affected_count < full.affected_count);

            let mut fresh = LayoutEngine::new(width as f32, 1000.0);
            for node in &doc.manifest.pages[0].nodes {
                if node.id == edited_tag_a.id {
                    fresh.add_node(&edited_tag_a, node.parent_id.clone());
                } else {
                    fresh.add_node(node, node.parent_id.clone());
                }
            }
            let fresh_full = run_layout(&mut fresh, &roots, None);
            assert_eq!(inc.content_hash, fresh_full.content_hash);

            // Wrap/Grid fixed-size overflow verification (Vertical and Both).
            let mut fixed_grid = doc.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id.as_str() == "grid-section")
                .unwrap()
                .clone();
            fixed_grid.size_mode = (SizeMode::Fill, SizeMode::Fixed);
            fixed_grid.geometry.height = 60.0;
            let mut ov_engine = LayoutEngine::new(width as f32, 1000.0);
            for node in &doc.manifest.pages[0].nodes {
                if node.id == fixed_grid.id {
                    ov_engine.add_node(&fixed_grid, node.parent_id.clone());
                } else {
                    ov_engine.add_node(node, node.parent_id.clone());
                }
            }
            let ov_res = run_layout(&mut ov_engine, &roots, None);
            assert_eq!(ov_res.nodes[&fixed_grid.id].overflow, Overflow::Vertical);
        }
    }
}

#[cfg(test)]
mod pf06_patch_tests {
    use super::*;
    use crate::projection::{NodeChange, ProjectionProfile, ProjectionSession};
    use serde_json::{Map, Value, json};

    fn doc_json() -> String {
        json!({
            "manifest": {
                "format_version": 1,
                "document_id": "pf06-doc",
                "project_id": "pf06-proj",
                "title": "PF06",
                "created_at": "0",
                "updated_at": "0",
                "active_branch": null,
                "revision": 1,
                "pages": [{
                    "id": "p1",
                    "name": "Page",
                    "ordered_root_ids": ["bg", "card"],
                    "nodes": [
                        {
                            "id": "bg", "kind": "rect", "name": "bg", "parent_id": null,
                            "children": [], "visible": true, "locked": false,
                            "geometry": {"x":0.0,"y":0.0,"width":200.0,"height":200.0,"rotation":0.0},
                            "layout": "none", "size_mode": ["fixed","fixed"],
                            "min": [0.0,0.0], "max": [10000.0,10000.0],
                            "paint": {"solid":{"r":240,"g":240,"b":240,"a":255}},
                            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
                        },
                        {
                            "id": "card", "kind": "rect", "name": "card", "parent_id": null,
                            "children": [], "visible": true, "locked": false,
                            "geometry": {"x":20.0,"y":20.0,"width":40.0,"height":30.0,"rotation":0.0},
                            "layout": "none", "size_mode": ["fixed","fixed"],
                            "min": [0.0,0.0], "max": [10000.0,10000.0],
                            "paint": {"solid":{"r":220,"g":30,"b":30,"a":255}},
                            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
                        }
                    ]
                }]
            },
            "tokens": [],
            "components": []
        })
        .to_string()
    }

    fn geometry_change(id: &str, x: f32, y: f32) -> NodeChange {
        let mut fields = Map::new();
        fields.insert(
            "geometry".to_string(),
            json!({"x":x,"y":y,"width":40.0,"height":30.0,"rotation":0.0}),
        );
        NodeChange {
            id: id.to_string(),
            fields,
        }
    }

    #[test]
    fn pf06_patch_matches_full_snapshot_and_bumps_revision() {
        let mut session = ProjectionSession::open_frame(
            &doc_json(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        let changes = vec![geometry_change("card", 90.0, 70.0)];
        session
            .patch(1, 2, 200.0, 200.0, ProjectionProfile::Rectangles, &changes)
            .unwrap();
        assert_eq!(session.scene().unwrap().revision, 2);
        assert_eq!(session.stats().mode, "patch");
        let patched_rgba = session.rgba().unwrap().to_vec();
        let patched_hash = session.scene().unwrap().layout_content_hash.clone();

        // Full snapshot of the moved document must match pixel-for-pixel.
        let mut moved: Value = serde_json::from_str(&doc_json()).unwrap();
        moved["manifest"]["revision"] = json!(2);
        moved["manifest"]["pages"][0]["nodes"][1]["geometry"]["x"] = json!(90.0);
        moved["manifest"]["pages"][0]["nodes"][1]["geometry"]["y"] = json!(70.0);
        let full = ProjectionSession::open_frame(
            &moved.to_string(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        assert_eq!(patched_rgba, full.rgba().unwrap());
        assert_eq!(patched_hash, full.scene().unwrap().layout_content_hash);
    }

    fn order_doc_json() -> String {
        let node = |id: &str, parent: Option<&str>, children: Vec<&str>, layout: Value| {
            json!({
                "id": id, "kind": "rect", "name": id, "parent_id": parent,
                "children": children, "visible": true, "locked": false,
                "geometry": {"x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0, "rotation": 0.0},
                "layout": layout, "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": 255, "g": 0, "b": 0, "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let row = json!({
            "row": {
                "gap": -50.0,
                "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0},
                "align": "start"
            }
        });
        json!({
            "manifest": {
                "format_version": 1,
                "document_id": "order-doc",
                "project_id": "order-proj",
                "title": "Order",
                "created_at": "0",
                "updated_at": "0",
                "active_branch": null,
                "revision": 1,
                "pages": [{
                    "id": "p1",
                    "name": "Page",
                    "ordered_root_ids": ["frame"],
                    "nodes": [
                        node("frame", None, vec!["a", "b"], row),
                        node("a", Some("frame"), vec![], json!("none")),
                        node("b", Some("frame"), vec![], json!("none")),
                    ]
                }]
            },
            "tokens": [],
            "components": []
        })
        .to_string()
    }

    #[test]
    fn pf06_patch_changing_only_stack_order_reorders_the_hit_test() {
        let mut session = ProjectionSession::open_frame(
            &order_doc_json(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        // The row's negative gap puts `b` over `a`'s right half; layer order draws `b` on top.
        assert_eq!(
            session.hit_test(75.0, 50.0).unwrap(),
            Some(Id::parse("b").unwrap()),
            "layer order draws b on top"
        );
        // The same document opened with `stack_order` stored draws `a` on top from the start.
        let mut stored: Value = serde_json::from_str(&order_doc_json()).unwrap();
        stored["manifest"]["pages"][0]["nodes"][1]["stack_order"] = json!(5);
        let opened = ProjectionSession::open_frame(
            &stored.to_string(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        assert_eq!(
            opened.hit_test(75.0, 50.0).unwrap(),
            Some(Id::parse("a").unwrap()),
            "stored stack_order draws a on top"
        );
        let mut fields = Map::new();
        fields.insert("stack_order".to_string(), json!(5));
        session
            .patch(
                1,
                2,
                200.0,
                200.0,
                ProjectionProfile::Rectangles,
                &[NodeChange {
                    id: "a".to_string(),
                    fields,
                }],
            )
            .unwrap();
        assert_eq!(
            session.hit_test(75.0, 50.0).unwrap(),
            Some(Id::parse("a").unwrap()),
            "stack_order puts a on top"
        );
    }

    #[test]
    fn pf06_patch_uses_dirty_rects_not_full_redraw() {
        let mut session = ProjectionSession::open_frame(
            &doc_json(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        let changes = vec![geometry_change("card", 90.0, 70.0)];
        session
            .patch(1, 2, 200.0, 200.0, ProjectionProfile::Rectangles, &changes)
            .unwrap();
        let stats = session.stats();
        assert!(
            !stats.full_redraw,
            "a bounded move must not force a full redraw"
        );
        assert!(!stats.dirty_rects.is_empty());
        assert!(
            stats.pixels_redrawn < 200 * 200,
            "redraw only the dirty region"
        );
    }

    #[test]
    fn pf06_revision_mismatch_rejected_and_session_unchanged() {
        let mut session = ProjectionSession::open_frame(
            &doc_json(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        let before_rgba = session.rgba().unwrap().to_vec();
        let changes = vec![geometry_change("card", 90.0, 70.0)];
        // Wrong base revision (session is at 1, patch claims base 5).
        let err = session
            .patch(5, 6, 200.0, 200.0, ProjectionProfile::Rectangles, &changes)
            .unwrap_err();
        assert!(err.to_string().contains("REVISION_MISMATCH"), "{err}");
        assert_eq!(session.rgba().unwrap(), before_rgba.as_slice());
        assert_eq!(session.scene().unwrap().revision, 1);
    }

    #[test]
    fn pf06_unsupported_patch_field_rejected() {
        let mut session = ProjectionSession::open_frame(
            &doc_json(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        let mut fields = Map::new();
        fields.insert("asset_ref".to_string(), json!("sha256:abc"));
        let changes = vec![NodeChange {
            id: "card".to_string(),
            fields,
        }];
        let err = session
            .patch(1, 2, 200.0, 200.0, ProjectionProfile::Rectangles, &changes)
            .unwrap_err();
        assert!(err.to_string().contains("UNSUPPORTED_PATCH_FIELD"), "{err}");
        assert_eq!(session.scene().unwrap().revision, 1);
    }

    #[test]
    fn pf07_unknown_effect_extent_forces_full_redraw() {
        // A node carrying an unsupported field (e.g. a future shadow) has an
        // unbounded effect extent: the patch must refresh the whole surface.
        let mut doc: Value = serde_json::from_str(&doc_json()).unwrap();
        doc["manifest"]["pages"][0]["nodes"][1]["shadow"] = json!({"blur": 8.0});
        let mut session = ProjectionSession::open_frame(
            &doc.to_string(),
            200.0,
            200.0,
            ProjectionProfile::Rectangles,
            true,
        )
        .unwrap();
        let changes = vec![geometry_change("card", 90.0, 70.0)];
        session
            .patch(1, 2, 200.0, 200.0, ProjectionProfile::Rectangles, &changes)
            .unwrap();
        assert!(
            session.stats().full_redraw,
            "unknown extent must force a full redraw"
        );
        assert!(session.stats().dirty_rects.is_empty());
    }
}
