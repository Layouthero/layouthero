//! The paint of 0.2.5 as pixels: strokes of chosen sides, fitted dashes, painted strokes and fills
//! over a picture.

use crate::assets;
use crate::surface_paint::paint_into;
use lh_core::surface::{
    CornerRadii, FillLayer, FillPaint, Gradient, GradientStop, NodeSurface, Rgba, ShadowEffect,
    StrokeAlign, StrokeLayer, StrokeSide, VectorVertex,
};
use lh_core::{NodeKind, Paint};

const SIZE: u32 = 60;
const RED: [u8; 4] = [255, 0, 0, 255];
const GREY: [u8; 4] = [200, 200, 200, 255];
const NONE: [u8; 4] = [0, 0, 0, 0];

fn rgb(r: u8, g: u8, b: u8) -> Rgba {
    Rgba { r, g, b, a: 255 }
}

fn stroke(thickness: f32, align: StrokeAlign) -> StrokeLayer {
    StrokeLayer {
        id: "s".into(),
        visible: true,
        thickness,
        align,
        cap: "butt".into(),
        join: "miter".into(),
        dash: vec![],
        color: rgb(255, 0, 0),
        sides: None,
        dash_fit: None,
        start_head: None,
        end_head: None,
        paint: None,
        color_token: None,
        color_opacity: None,
        width_token: None,
    }
}

fn across() -> FillPaint {
    FillPaint::Gradient {
        gradient: Gradient::Linear {
            x0: 0.0,
            y0: 0.0,
            x1: 1.0,
            y1: 0.0,
            stops: vec![
                GradientStop {
                    id: "a".into(),
                    offset: 0.0,
                    color: rgb(0, 0, 0),
                    color_token: None,
                    color_opacity: None,
                },
                GradientStop {
                    id: "b".into(),
                    offset: 1.0,
                    color: rgb(0, 0, 255),
                    color_token: None,
                    color_opacity: None,
                },
            ],
        },
    }
}

/// A grey box from 10 to 50, `height` high, with the surface drawn.
fn painted(
    height: f32,
    kind: NodeKind,
    surface: &NodeSurface,
) -> impl Fn(u32, u32) -> [u8; 4] + use<> {
    let mut buf = vec![0_u8; (SIZE * SIZE * 4) as usize];
    let paint = Paint::Solid {
        r: 200,
        g: 200,
        b: 200,
        a: 255,
    };
    paint_into(
        &mut buf, SIZE, SIZE, 10.0, 10.0, 40.0, height, kind, &paint, surface, None,
    );
    move |x, y| {
        let at = ((y * SIZE + x) * 4) as usize;
        [buf[at], buf[at + 1], buf[at + 2], buf[at + 3]]
    }
}

fn stroked(stroke: StrokeLayer) -> NodeSurface {
    NodeSurface {
        strokes: Some(vec![stroke]),
        ..Default::default()
    }
}

#[test]
fn only_the_chosen_sides_have_a_line() {
    for (align, row) in [
        (StrokeAlign::Inner, 11),
        (StrokeAlign::Center, 10),
        (StrokeAlign::Outer, 8),
    ] {
        let mut line = stroke(4.0, align);
        line.sides = Some(vec![StrokeSide::Top]);
        let px = painted(40.0, NodeKind::Rect, &stroked(line));
        assert_eq!(px(30, row), RED, "{align:?}");
        assert_eq!(px(10, row), RED, "{align:?} runs to the corner");
        assert_eq!(px(10, 30), GREY, "{align:?} no left line");
        assert_eq!(px(9, 30), NONE, "{align:?} nothing left of the box");
        assert_eq!(px(30, 49), GREY, "{align:?} no bottom line");
        assert_eq!(px(30, 51), NONE, "{align:?}");
    }
}

#[test]
fn two_chosen_sides_fill_the_corner_between_them() {
    let mut line = stroke(4.0, StrokeAlign::Outer);
    line.sides = Some(vec![StrokeSide::Top, StrokeSide::Left]);
    let px = painted(40.0, NodeKind::Rect, &stroked(line));
    assert_eq!(px(7, 7), RED);
    assert_eq!(px(7, 30), RED);
    assert_eq!(px(30, 7), RED);
    assert_eq!(px(52, 30), NONE);
    assert_eq!(px(30, 52), NONE);
}

#[test]
fn a_single_side_tapers_along_a_round_corner() {
    let mut line = stroke(6.0, StrokeAlign::Inner);
    line.sides = Some(vec![StrokeSide::Top]);
    let surface = NodeSurface {
        corners: Some(CornerRadii {
            radii: [16.0; 4],
            smooth: 0.0,
            proportion_lock: false,
        }),
        ..stroked(line)
    };
    let px = painted(40.0, NodeKind::Rect, &surface);
    assert_eq!(px(30, 12), RED);
    // At the start of the curve on the left side the line has thinned to nothing.
    assert_eq!(px(10, 27), GREY);
    assert_eq!(px(10, 10), NONE, "outside the round corner");
}

#[test]
fn fitted_dashes_stand_on_every_corner_whatever_the_size() {
    for height in [31.0, 40.0, 43.0] {
        let mut line = stroke(2.0, StrokeAlign::Inner);
        line.dash = vec![6.0, 5.0];
        line.dash_fit = Some("corners".into());
        let px = painted(height, NodeKind::Rect, &stroked(line));
        let bottom = 10 + height as u32 - 1;
        for (x, y) in [(10, 10), (49, 10), (10, bottom), (49, bottom)] {
            assert_eq!(px(x, y), RED, "corner {x},{y} at height {height}");
        }
        assert!(
            (14..46).any(|x| px(x, 10) == GREY),
            "there are gaps at height {height}"
        );
    }
}

#[test]
fn dashes_of_chosen_sides_stay_on_them() {
    let mut line = stroke(2.0, StrokeAlign::Inner);
    line.dash = vec![4.0, 4.0];
    line.sides = Some(vec![StrokeSide::Bottom]);
    let px = painted(40.0, NodeKind::Rect, &stroked(line));
    let row: Vec<bool> = (10..50).map(|x| px(x, 49) == RED).collect();
    assert!(row.iter().any(|on| *on) && row.iter().any(|on| !*on));
    assert!((10..50).all(|x| px(x, 10) == GREY));
}

#[test]
fn a_gradient_is_painted_along_a_stroke_of_a_box_and_of_a_path() {
    let mut line = stroke(6.0, StrokeAlign::Inner);
    line.paint = Some(across());
    let check = |px: &dyn Fn(u32, u32) -> [u8; 4], what: &str| {
        let (left, right) = (px(12, 30), px(47, 30));
        assert!(left[2] < 40 && left[3] == 255, "{what}: {left:?}");
        assert!(right[2] > 215 && right[0] == 0, "{what}: {right:?}");
    };
    check(
        &painted(40.0, NodeKind::Rect, &stroked(line.clone())),
        "box",
    );
    line.align = StrokeAlign::Center;
    let oval = painted(40.0, NodeKind::Ellipse, &stroked(line.clone()));
    assert!(oval(11, 30)[2] < 40, "ellipse: {:?}", oval(11, 30));
    assert!(oval(48, 30)[2] > 215, "ellipse: {:?}", oval(48, 30));
    let square = [(0.0, 0.0), (40.0, 0.0), (40.0, 40.0), (0.0, 40.0)];
    let path = NodeSurface {
        network: Some(lh_core::surface::VectorNetwork {
            vertices: square
                .iter()
                .enumerate()
                .map(|(i, (x, y))| VectorVertex {
                    id: format!("v{i}"),
                    x: *x,
                    y: *y,
                })
                .collect(),
            edges: (0..4)
                .map(|i| lh_core::surface::VectorEdge {
                    id: format!("e{i}"),
                    a: format!("v{i}"),
                    b: format!("v{}", (i + 1) % 4),
                })
                .collect(),
            regions: vec![],
        }),
        ..stroked(line)
    };
    check(&painted(40.0, NodeKind::Rect, &path), "path");
}

#[test]
fn a_picture_lies_over_the_fills_until_the_fills_are_drawn_on_it() {
    assets::register_rgba("f04-green", 2, 2, [0, 255, 0, 255].repeat(4)).unwrap();
    let half_red = FillLayer {
        id: "f".into(),
        visible: true,
        opacity: 0.5,
        blend: "normal".into(),
        paint: FillPaint::Solid {
            color: rgb(255, 0, 0),
            color_token: None,
            color_opacity: None,
        },
    };
    let draw = |on_content: Option<bool>| {
        let surface = NodeSurface {
            fills: Some(vec![half_red.clone()]),
            on_content,
            ..Default::default()
        };
        let mut buf = vec![0_u8; 16 * 16 * 4];
        crate::surface_paint::paint_box(
            &mut buf,
            (16, 16),
            (0.0, 0.0, 16.0, 16.0),
            None,
            NodeKind::Image,
            &Paint::None,
            &surface,
            Some("f04-green"),
            crate::Clip::default(),
        );
        [buf[0], buf[1], buf[2], buf[3]]
    };
    assert_eq!(draw(None), [0, 255, 0, 255]);
    let over = draw(Some(true));
    assert!(over[0] > 120 && over[1] > 120 && over[2] == 0, "{over:?}");
}

/// A square letter with a square hole, painted as a text layer from 10 to 50.
fn letters(paint: Paint, surface: NodeSurface) -> impl Fn(u32, u32) -> [u8; 4] {
    // The hole turns the other way round, as the inner outline of an "o" does.
    let outlines = std::sync::Arc::new(vec![
        vec![(20.0, 20.0), (40.0, 20.0), (40.0, 40.0), (20.0, 40.0)],
        vec![(25.0, 25.0), (25.0, 35.0), (35.0, 35.0), (35.0, 25.0)],
    ]);
    let mut raster = crate::Rasterizer::new(SIZE, SIZE);
    raster.draw_items(&[crate::DisplayItem::GlyphPaint {
        id: lh_core::Id::parse("words").unwrap(),
        rect: lh_core::Geometry {
            x: 10.0,
            y: 10.0,
            width: 40.0,
            height: 40.0,
            rotation: 0.0,
        },
        cut: lh_core::Geometry {
            x: 10.0,
            y: 10.0,
            width: 40.0,
            height: 40.0,
            rotation: 0.0,
        },
        paint,
        surface,
        fill: outlines.clone(),
        outline: outlines,
        transform: crate::Transform::identity(),
        clip: None,
        fx: None,
    }]);
    let image = raster.into_image();
    move |x, y| image.get_pixel(x, y).0
}

fn gradient_fill() -> FillLayer {
    FillLayer {
        id: "f".into(),
        visible: true,
        opacity: 1.0,
        blend: "normal".into(),
        paint: across(),
    }
}

#[test]
fn a_gradient_paints_the_letters_and_not_the_hole_in_them() {
    let black = Paint::Solid {
        r: 0,
        g: 0,
        b: 0,
        a: 255,
    };
    let px = letters(
        black,
        NodeSurface {
            fills: Some(vec![gradient_fill()]),
            on_content: Some(true),
            ..Default::default()
        },
    );
    let (left, right) = (px(21, 30), px(38, 30));
    // The gradient spans the box of the layer, not the letter.
    assert!(left[2] > 55 && left[2] < 90 && left[3] == 255, "{left:?}");
    assert!(right[2] > 170 && right[2] < 200, "{right:?}");
    assert_eq!(px(30, 30), NONE);
    assert_eq!(px(15, 30), NONE);
}

#[test]
fn an_outline_of_letters_lies_inside_or_outside_them() {
    let grey = Paint::Solid {
        r: 200,
        g: 200,
        b: 200,
        a: 255,
    };
    for (align, inside, outside, in_hole) in [
        (StrokeAlign::Inner, RED, NONE, NONE),
        (StrokeAlign::Outer, GREY, RED, RED),
        (StrokeAlign::Center, RED, RED, RED),
    ] {
        let px = letters(
            grey.clone(),
            NodeSurface {
                strokes: Some(vec![stroke(4.0, align)]),
                on_content: Some(true),
                ..Default::default()
            },
        );
        assert_eq!(px(21, 30), inside, "{align:?} just inside the letter");
        assert_eq!(px(18, 30), outside, "{align:?} just outside the letter");
        assert_eq!(px(26, 30), in_hole, "{align:?} just inside the hole");
        assert_eq!(px(30, 30), NONE, "{align:?} the middle of the hole");
    }
}

fn shadow(kind: &str, offset: (f32, f32), blur: f32) -> ShadowEffect {
    ShadowEffect {
        id: format!("{kind}-{blur}"),
        visible: true,
        kind: kind.into(),
        blur,
        spread: 0.0,
        offset_x: offset.0,
        offset_y: offset.1,
        color: Rgba {
            r: 255,
            g: 0,
            b: 0,
            a: 255,
        },
        behind: None,
        color_token: None,
        color_opacity: None,
    }
}

const BLACK: Paint = Paint::Solid {
    r: 0,
    g: 0,
    b: 0,
    a: 255,
};

fn shadowed(shadow: ShadowEffect) -> NodeSurface {
    NodeSurface {
        shadows: Some(vec![shadow]),
        on_content: Some(true),
        ..Default::default()
    }
}

#[test]
fn a_drop_shadow_is_cast_by_the_letters_and_lies_under_them() {
    let px = letters(BLACK, shadowed(shadow("outer", (4.0, 4.0), 0.0)));
    // The letter lies over its shadow.
    assert_eq!(px(22, 30), [0, 0, 0, 255]);
    // Beside the letter and in its hole the moved letter shows.
    assert_eq!(px(42, 30), RED);
    assert_eq!(px(27, 27), RED);
    assert_eq!(px(12, 12), NONE);
    assert_eq!(px(33, 33), NONE, "the hole of the shadow is moved too");
}

#[test]
fn an_inner_shadow_lies_on_the_letters_along_one_edge() {
    let px = letters(BLACK, shadowed(shadow("inner", (3.0, 0.0), 0.0)));
    assert_eq!(px(21, 30), RED);
    assert_eq!(px(24, 30), [0, 0, 0, 255]);
    // The hole casts it on the letter at its right.
    assert_eq!(px(36, 30), RED);
    assert_eq!(px(39, 30), [0, 0, 0, 255]);
    assert_eq!(px(30, 30), NONE);
    assert_eq!(px(18, 30), NONE);
}

#[test]
fn a_soft_shadow_of_letters_is_as_soft_as_that_of_a_box() {
    let square = vec![vec![
        (20.0_f32, 20.0),
        (44.0, 20.0),
        (44.0, 44.0),
        (20.0, 44.0),
    ]];
    let at = |item: crate::DisplayItem| {
        let mut raster = crate::Rasterizer::new(SIZE, SIZE);
        raster.draw_items(&[item]);
        raster.into_image()
    };
    let rect = lh_core::Geometry {
        x: 20.0,
        y: 20.0,
        width: 24.0,
        height: 24.0,
        rotation: 0.0,
    };
    let cast = shadow("outer", (6.0, 6.0), 8.0);
    let words = at(crate::DisplayItem::GlyphPaint {
        id: lh_core::Id::parse("words").unwrap(),
        rect,
        cut: rect,
        paint: BLACK,
        surface: shadowed(cast.clone()),
        fill: std::sync::Arc::new(square.clone()),
        outline: std::sync::Arc::new(square),
        transform: crate::Transform::identity(),
        clip: None,
        fx: None,
    });
    let boxed = at(crate::DisplayItem::Surface {
        id: lh_core::Id::parse("box").unwrap(),
        rect,
        paint: BLACK,
        kind: NodeKind::Rect,
        surface: NodeSurface {
            shadows: Some(vec![cast]),
            ..Default::default()
        },
        transform: crate::Transform::identity(),
        clip: None,
        image: None,
        fx: None,
    });
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (a, b) = (words.get_pixel(x, y).0, boxed.get_pixel(x, y).0);
            assert!(a[3].abs_diff(b[3]) <= 10, "{x},{y}: {a:?} {b:?}");
        }
    }
}

#[test]
fn letters_blur_and_mix_as_a_layer_does() {
    let square = std::sync::Arc::new(vec![vec![
        (20.0_f32, 20.0),
        (40.0, 20.0),
        (40.0, 40.0),
        (20.0, 40.0),
    ]]);
    let draw = |blurs: Vec<crate::BlurSpec>, mode: Option<&str>| {
        let mut raster = crate::Rasterizer::new(SIZE, SIZE);
        let rect = lh_core::Geometry {
            x: 10.0,
            y: 10.0,
            width: 40.0,
            height: 40.0,
            rotation: 0.0,
        };
        let fx = crate::SurfaceFx {
            blurs,
            blend: mode.map(|mode| crate::BlendSpec {
                mode: mode.into(),
                group: None,
            }),
            ..Default::default()
        };
        raster.draw_items(&[
            crate::DisplayItem::Rect {
                id: lh_core::Id::parse("ground").unwrap(),
                rect,
                paint: Paint::Solid {
                    r: 200,
                    g: 200,
                    b: 200,
                    a: 255,
                },
                transform: crate::Transform::identity(),
                clip: None,
            },
            crate::DisplayItem::GlyphPaint {
                id: lh_core::Id::parse("words").unwrap(),
                rect,
                cut: rect,
                paint: Paint::Solid {
                    r: 100,
                    g: 200,
                    b: 255,
                    a: 255,
                },
                surface: NodeSurface {
                    on_content: Some(true),
                    ..Default::default()
                },
                fill: square.clone(),
                outline: square.clone(),
                transform: crate::Transform::identity(),
                clip: None,
                fx: Some(Box::new(fx)),
            },
        ]);
        raster.into_image()
    };
    let soft = crate::BlurSpec {
        kind: "layer".into(),
        radius: 3.0,
        progressive: None,
        preview_budget: None,
    };
    let sharp = draw(Vec::new(), None);
    let blurred = draw(vec![soft], None);
    assert_eq!(sharp.get_pixel(41, 30).0, [200, 200, 200, 255]);
    assert_ne!(blurred.get_pixel(41, 30).0, [200, 200, 200, 255]);
    assert_eq!(blurred.get_pixel(30, 30).0, [100, 200, 255, 255]);
    let mixed = draw(Vec::new(), Some("multiply"));
    assert_eq!(mixed.get_pixel(30, 30).0, [78, 156, 200, 255]);
}
