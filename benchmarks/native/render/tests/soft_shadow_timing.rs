//! What soft shadows cost. Ignored in the suite because a time depends on the machine:
//! `cargo test --release -p lh-render --test soft_shadow_timing -- --ignored --nocapture`.
//! `SOFT_SHADOW_DUMP=<file>` writes the picture; `SOFT_SHADOW_REFERENCE=<file>` compares with one.

use lh_core::surface::{CornerRadii, NodeSurface, Rgba, ShadowEffect};
use lh_core::{Geometry, Id, NodeKind, Paint};
use lh_render::{DisplayItem, Rasterizer, Transform};
use std::time::Instant;

const WIDTH: u32 = 1460;
const HEIGHT: u32 = 920;

/// 400 round cards on a white page; `step` moves every other card by a part of a pixel.
fn cards(blur: f32, step: f32) -> Vec<DisplayItem> {
    let white = Paint::Solid {
        r: 255,
        g: 255,
        b: 255,
        a: 255,
    };
    let rect = |x, y, width, height| Geometry {
        x,
        y,
        width,
        height,
        rotation: 0.0,
    };
    let mut items = vec![DisplayItem::Rect {
        id: Id::parse("page").unwrap(),
        rect: rect(0.0, 0.0, WIDTH as f32, HEIGHT as f32),
        paint: white.clone(),
        transform: Transform::identity(),
        clip: None,
    }];
    let surface = NodeSurface {
        corners: Some(CornerRadii {
            radii: [10.0; 4],
            smooth: 0.0,
            proportion_lock: false,
        }),
        shadows: Some(vec![ShadowEffect {
            behind: None,
            id: "s".into(),
            visible: true,
            kind: "outer".into(),
            blur,
            spread: 0.0,
            offset_x: 0.0,
            offset_y: 4.0,
            color: Rgba {
                r: 0,
                g: 0,
                b: 0,
                a: 80,
            },
            color_token: None,
            color_opacity: None,
        }]),
        ..NodeSurface::default()
    };
    for i in 0..400_u16 {
        let (col, row) = (f32::from(i % 20), f32::from(i / 20));
        let part = f32::from(i % 2) * step;
        items.push(DisplayItem::Surface {
            id: Id::parse(&format!("card-{i}")).unwrap(),
            rect: rect(12.0 + col * 72.0 + part, 10.0 + row * 45.0, 56.0, 30.0),
            paint: white.clone(),
            kind: NodeKind::Rect,
            surface: surface.clone(),
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: None,
        });
    }
    items
}

#[test]
#[ignore = "a measurement, not a check"]
fn four_hundred_round_cards() {
    let mut picture = Vec::new();
    for (name, blur, step) in [
        ("blur 0", 0.0, 0.0),
        ("blur 12", 12.0, 0.0),
        ("blur 12, half of the cards at x + 0.3", 12.0, 0.3),
        ("blur 24", 24.0, 0.0),
    ] {
        let items = cards(blur, step);
        let mut times: Vec<f64> = (0..70)
            .map(|_| {
                let start = Instant::now();
                let mut raster = Rasterizer::new(WIDTH, HEIGHT);
                raster.draw_items(&items);
                std::hint::black_box(raster.as_raw());
                start.elapsed().as_secs_f64() * 1000.0
            })
            .skip(10)
            .collect();
        times.sort_by(f64::total_cmp);
        println!(
            "{name}: median {:.2} ms, p95 {:.2} ms, fastest {:.2} ms (60 frames)",
            times[30], times[57], times[0]
        );
        let mut raster = Rasterizer::new(WIDTH, HEIGHT);
        raster.draw_items(&items);
        picture.extend_from_slice(raster.as_raw());
    }
    if let Ok(path) = std::env::var("SOFT_SHADOW_DUMP") {
        std::fs::write(path, &picture).unwrap();
    }
    if let Ok(path) = std::env::var("SOFT_SHADOW_REFERENCE") {
        let reference = std::fs::read(path).unwrap();
        assert_eq!(reference.len(), picture.len());
        let steps = |(a, b): (&u8, &u8)| a.abs_diff(*b);
        let largest = reference.iter().zip(&picture).map(steps).max();
        let changed = reference
            .iter()
            .zip(&picture)
            .filter(|(a, b)| a != b)
            .count();
        println!("against the reference: {changed} channel values differ, by at most {largest:?}");
    }
}
