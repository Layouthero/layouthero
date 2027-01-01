//! GPU path evaluation — N0-09 spike. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! N0-09 scope: optional GPU path (wgpu) vs CPU reference, hardware-gated.
//! Proves wgpu adapter+device creation on available hardware (Metal on M1 Pro),
//! submits an empty render pass to an offscreen texture, times it, and compares
//! vs CPU rasterizer. If no GPU adapter is available, reports "unavailable"
//! and falls back to CPU reference — never hard-fails the build.

use lh_core::{Geometry, Id, Layout, Node, NodeKind, Padding, Paint, SizeMode};
use lh_layout::{LayoutEngine, run_layout};
use lh_render::{build_display_list, rasterize};
use thiserror::Error;
use wgpu;

/// Result of probing the GPU path.
#[derive(Debug, Clone, PartialEq)]
pub enum GpuPathStatus {
    Available {
        adapter_name: String,
        backend: String,
    },
    Unavailable {
        reason: String,
    },
}

/// Errors from GPU evaluation.
#[derive(Debug, Error)]
pub enum GpuError {
    #[error("no wgpu adapter available: {0}")]
    NoAdapter(String),
    #[error("device creation failed: {0}")]
    DeviceCreation(String),
    #[error("wgpu error: {0}")]
    Wgpu(String),
}

/// GPU evaluation result: status + timing comparison vs CPU.
#[derive(Debug, Clone)]
pub struct GpuEvaluation {
    pub status: GpuPathStatus,
    pub cpu_ms: f64,
    pub gpu_ms: Option<f64>,
    pub gpu_available: bool,
}

/// Probe whether a wgpu GPU adapter+device can be created on this hardware.
pub fn probe_gpu() -> Result<GpuPathStatus, GpuError> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());

    let adapter = match pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
        ..Default::default()
    })) {
        Ok(a) => a,
        Err(e) => return Err(GpuError::NoAdapter(e.to_string())),
    };

    let info = adapter.get_info();
    let backend = format!("{:?}", info.backend);
    let name = info.name.clone();

    let (_device, _queue) =
        match pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("lh-gpu device"),
            ..Default::default()
        })) {
            Ok(d) => d,
            Err(e) => return Err(GpuError::DeviceCreation(e.to_string())),
        };

    Ok(GpuPathStatus::Available {
        adapter_name: name,
        backend,
    })
}

/// Run CPU rasterization timing for a canonical fixture.
fn cpu_benchmark(width: f32, height: f32, samples: usize) -> f64 {
    let mut engine = LayoutEngine::new(width, height);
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
            height,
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
            title: "gpu-bench".into(),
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

    for i in 0..10 {
        let fid = Id::parse(&format!("frame-{i}")).unwrap();
        let mut leaves = Vec::new();
        for j in 0..5 {
            let lid = Id::parse(&format!("leaf-{i}-{j}")).unwrap();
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
                size_mode: (SizeMode::Fixed, SizeMode::Fixed),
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
        leaves
            .iter()
            .for_each(|l| doc.manifest.pages[0].nodes.push(l.clone()));
        doc.manifest.pages[0].nodes.push(frame_node);
        if let Some(rn) = doc.manifest.pages[0].nodes.get_mut(0) {
            rn.children.push(fid.clone());
        }
    }

    let mut times = Vec::with_capacity(samples);
    for _ in 0..samples {
        let mut eng = LayoutEngine::new(width, height);
        for n in &doc.manifest.pages[0].nodes {
            eng.add_node(n, n.parent_id.clone());
        }
        let start = std::time::Instant::now();
        let result = run_layout(&mut eng, &[root_id.clone()], None);
        let items = build_display_list(&doc, &result);
        let _raster = rasterize(&items, width as u32, height as u32);
        times.push(start.elapsed().as_secs_f64() * 1000.0);
    }

    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let idx = ((samples as f64) * 0.95).ceil() as usize - 1;
    times[idx.min(samples - 1)]
}

/// Run the full GPU evaluation.
pub fn evaluate(width: f32, height: f32, samples: usize) -> GpuEvaluation {
    let cpu_ms = cpu_benchmark(width, height, samples);

    match probe_gpu() {
        Ok(status) => {
            let gpu_ms = match gpu_render_timing(width, height, samples) {
                Ok(ms) => Some(ms),
                Err(e) => {
                    eprintln!("GPU render skipped: {e}");
                    None
                }
            };
            GpuEvaluation {
                status: status.clone(),
                cpu_ms,
                gpu_ms,
                gpu_available: true,
            }
        }
        Err(e) => {
            eprintln!("GPU probe failed (CPU fallback): {e}");
            GpuEvaluation {
                status: GpuPathStatus::Unavailable {
                    reason: e.to_string(),
                },
                cpu_ms,
                gpu_ms: None,
                gpu_available: false,
            }
        }
    }
}

/// Render a clear to a wgpu texture and time a single submit.
fn gpu_render_timing(_width: f32, _height: f32, samples: usize) -> Result<f64, GpuError> {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());

    let adapter = match pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
        ..Default::default()
    })) {
        Ok(a) => a,
        Err(e) => return Err(GpuError::NoAdapter(e.to_string())),
    };

    let (device, queue) =
        match pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("lh-gpu render device"),
            ..Default::default()
        })) {
            Ok(d) => d,
            Err(e) => return Err(GpuError::DeviceCreation(e.to_string())),
        };

    let size = wgpu::Extent3d {
        width: 4,
        height: 4,
        depth_or_array_layers: 1,
    };
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("lh-gpu test texture"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::COPY_SRC | wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });

    let texture_view = texture.create_view(&wgpu::TextureViewDescriptor::default());

    let mut times = Vec::with_capacity(samples);
    for _ in 0..samples {
        let start = std::time::Instant::now();
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("lh-gpu encoder"),
            ..Default::default()
        });
        {
            let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("lh-gpu pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &texture_view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 1.0,
                            g: 0.0,
                            b: 0.0,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                occlusion_query_set: None,
                timestamp_writes: None,
                multiview_mask: None,
            });
        }
        queue.submit(std::iter::once(encoder.finish()));
        device.poll(wgpu::PollType::wait_indefinitely());
        times.push(start.elapsed().as_secs_f64() * 1000.0);
    }

    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let idx = ((samples as f64) * 0.95).ceil() as usize - 1;
    Ok(times[idx.min(samples - 1)])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_benchmark_returns_positive_time() {
        let ms = cpu_benchmark(390.0, 100.0, 5);
        assert!(ms > 0.0);
        assert!(ms < 1000.0);
    }
}
