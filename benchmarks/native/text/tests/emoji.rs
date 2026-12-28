//! Color emoji (`text.emoji.1`) with the color test font of `scripts/fonts/make-test-fonts.mjs`, whose
//! emoji are squares. The engine keeps one emoji font for its life, so every test hands over the same one.

use lh_text::{
    EMOJI_COLOR, EMOJI_TEXT, FontFileError, ListItem, PINNED_FONT_ID, ParagraphOptions,
    ShapedInkReport, TextSpan, TextStyleOptions, has_emoji_font,
    measure_pinned_paragraph_with_style, register_emoji_font, shape_pinned_ink_with_style,
};

const COLOR: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-color.ttf");
const PLAIN: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-regular.ttf");

const YELLOW: [u8; 4] = [255, 204, 0, 255];
const DARK: [u8; 4] = [32, 32, 32, 255];
const RED: [u8; 4] = [220, 30, 60, 255];
const BLUE: [u8; 4] = [20, 110, 220, 255];
const WHITE: [u8; 4] = [255, 255, 255, 255];
const FAMILY: &str = "👩\u{200D}👧";
const SIZE: f32 = 32.0;

fn emoji() -> TextStyleOptions {
    register_emoji_font(COLOR).expect("color font");
    TextStyleOptions::default().with_emoji(true)
}

fn ink(text: &str, style: &TextStyleOptions) -> ShapedInkReport {
    shape_pinned_ink_with_style(PINNED_FONT_ID, text, SIZE, 1000.0, 0.0, 0.0, style).expect("shape")
}

fn width(text: &str, style: &TextStyleOptions) -> f32 {
    measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, 1000.0, style)
        .expect("measure")
        .width
}

/// The colors of the emoji contours in drawing order.
fn colors(report: &ShapedInkReport) -> Vec<[u8; 4]> {
    report
        .paints
        .iter()
        .filter(|&&paint| paint & EMOJI_COLOR != 0)
        .map(|&paint| report.palette[usize::from(paint & !EMOJI_COLOR)])
        .collect()
}

#[test]
fn a_font_without_color_layers_is_not_an_emoji_font() {
    let refused = register_emoji_font(PLAIN);
    // Once a test of this file has handed the color font over, a second file is left alone.
    assert!(
        matches!(refused, Err(FontFileError::Format(_))) || refused.is_ok() && has_emoji_font(),
        "{refused:?}"
    );
    assert!(register_emoji_font(b"not a font").is_err() || has_emoji_font());
}

/// A session keeps the outlines of every layer, and an emoji has thousands of points: a contour grown
/// point by point held up to twice the room of what is in it.
#[test]
fn a_shaped_outline_holds_no_spare_room() {
    let report = ink("Ship it \u{1F600} o8", &emoji());
    assert!(report.contours.len() > 4);
    for contour in &report.contours {
        assert_eq!(contour.capacity(), contour.len(), "{contour:?}");
    }
}

#[test]
fn an_emoji_inside_a_sentence_is_drawn_in_its_colors() {
    let style = emoji();
    let report = ink("a\u{1F600}b", &style);
    assert_eq!(colors(&report), vec![YELLOW, DARK, DARK]);
    assert!(report.missing_glyphs.is_none(), "{report:?}");
    assert!(report.fallbacks.is_empty(), "{report:?}");
    // The letters around it keep the paint of the text.
    assert_eq!(report.paints.first(), Some(&0));
    assert_eq!(report.paints.last(), Some(&0));
    let without = ink("a\u{1F600}b", &TextStyleOptions::default());
    assert!(without.palette.is_empty() && without.paints.is_empty());
    assert!(without.missing_glyphs.is_some());
}

#[test]
fn a_sequence_is_one_sign() {
    let style = emoji();
    for (text, drawn) in [
        (FAMILY, vec![RED, BLUE]),
        ("\u{1F44D}\u{1F3FD}", vec![YELLOW, DARK]),
        ("\u{1F1F5}\u{1F1F1}", vec![WHITE, RED]),
        ("1\u{FE0F}\u{20E3}", vec![BLUE, WHITE]),
    ] {
        let report = ink(text, &style);
        assert_eq!(colors(&report), drawn, "{text:?}");
        assert!(
            (width(text, &style) - SIZE).abs() < 0.01,
            "{text:?} {}",
            width(text, &style)
        );
        assert!(report.missing_glyphs.is_none(), "{text:?} {report:?}");
    }
    assert_eq!(
        colors(&ink("\u{1F1F5}\u{1F1F1}\u{1F1E9}\u{1F1EA}", &style)),
        vec![WHITE, RED, DARK, BLUE]
    );
}

#[test]
fn what_is_text_by_default_stays_with_the_text_fonts() {
    let style = emoji();
    let plain = TextStyleOptions::default();
    for text in [
        "1 \u{A9} 2024",
        "\u{2764}\u{FE0E}",
        "Plain text, fi - office",
    ] {
        let report = ink(text, &style);
        assert!(report.palette.is_empty(), "{text:?}");
        assert_eq!(report.contours, ink(text, &plain).contours, "{text:?}");
    }
    assert_eq!(colors(&ink("\u{A9}\u{FE0F}", &style)), vec![BLUE, WHITE]);
    assert_eq!(colors(&ink("\u{2764}\u{FE0F}", &style)), vec![RED]);
    assert!((width("\u{2764}\u{FE0F}", &style) - SIZE).abs() < 0.01);
}

#[test]
fn a_layer_in_the_color_of_the_text_keeps_the_paint_of_its_range() {
    let style = emoji().with_spans(vec![TextSpan {
        start: 0,
        end: 3,
        paint: 2,
        ..TextSpan::default()
    }]);
    let report = ink("\u{2705}", &style);
    assert_eq!(report.paints.len(), 2);
    assert_eq!(report.paints[1], EMOJI_TEXT | 2);
    assert_eq!(report.palette, vec![[0, 150, 80, 128]]);
}

#[test]
fn a_space_beside_an_emoji_is_the_space_of_the_text() {
    let style = emoji();
    let space = width("a a", &style) - 2.0 * width("a", &style);
    for text in ["\u{1F600} \u{1F600}", " \u{1F600}"] {
        let squares = text.chars().filter(|&ch| ch != ' ').count() as f32;
        assert!(
            (width(text, &style) - squares * SIZE - space).abs() < 0.01,
            "{text:?}"
        );
        assert!(ink(text, &style).missing_glyphs.is_none());
    }
}

#[test]
fn a_narrow_box_breaks_between_clusters_only() {
    let style = emoji();
    let text = format!("{FAMILY}{FAMILY}\u{1F44D}\u{1F3FD}\u{1F1F5}\u{1F1F1}");
    let measured =
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, &text, SIZE, SIZE * 1.5, &style)
            .expect("measure");
    let lines: Vec<&str> = measured
        .lines
        .iter()
        .map(|line| &text[line.start..line.end])
        .collect();
    assert_eq!(
        lines,
        vec![FAMILY, FAMILY, "\u{1F44D}\u{1F3FD}", "\u{1F1F5}\u{1F1F1}"]
    );
}

#[test]
fn a_range_that_cuts_a_cluster_leaves_it_in_the_style_of_its_start() {
    let style = emoji();
    let second = FAMILY.len() - "\u{1F467}".len();
    let cut = style.clone().with_spans(vec![TextSpan {
        start: second,
        end: FAMILY.len(),
        underline: true,
        font_size: Some(64.0),
        ..TextSpan::default()
    }]);
    assert_eq!(ink(FAMILY, &cut).contours, ink(FAMILY, &style).contours);
    // From the start of the cluster the range takes all of it.
    let whole = style.clone().with_spans(vec![TextSpan {
        start: 0,
        end: 4,
        font_size: Some(64.0),
        ..TextSpan::default()
    }]);
    assert!((width(FAMILY, &whole) - 64.0).abs() < 0.01);
}

#[test]
fn letter_spacing_stands_between_emoji_not_inside_them() {
    let style = emoji().with_letter_spacing(Some(10.0));
    let text = format!("{FAMILY}\u{2764}\u{FE0F}\u{1F600}");
    assert!(
        (width(&text, &style) - 3.0 * (SIZE + 10.0)).abs() < 0.01,
        "{}",
        width(&text, &style)
    );
    assert_eq!(colors(&ink(&text, &style)).len(), 6);
}

#[test]
fn an_emoji_marker_of_a_list_is_drawn_in_color() {
    let style = emoji().with_paragraph(ParagraphOptions {
        items: vec![Some(ListItem {
            marker: "\u{2764}\u{FE0F}".to_string(),
            indent: 40.0,
        })],
        ..ParagraphOptions::default()
    });
    assert_eq!(colors(&ink("item", &style)), vec![RED]);
}

#[test]
fn a_line_cut_with_an_ellipsis_ends_on_a_whole_cluster() {
    let style = emoji().with_paragraph(ParagraphOptions {
        line_limit: Some(1),
        ..ParagraphOptions::default()
    });
    let text = format!("{FAMILY}{FAMILY}{FAMILY} {FAMILY}");
    let report =
        shape_pinned_ink_with_style(PINNED_FONT_ID, &text, SIZE, SIZE * 2.95, 0.0, 0.0, &style)
            .expect("shape");
    // Two whole families and the sign: no half of a third one.
    assert_eq!(colors(&report), vec![RED, BLUE, RED, BLUE]);
}

#[test]
fn a_joiner_in_arabic_text_changes_nothing() {
    let on = emoji();
    let off = TextStyleOptions::default();
    let first = "\u{647}\u{647}\u{647}\u{200D}";
    let both = format!("{first} \u{628}\u{628}\u{628}");
    let lines = |width: f32| {
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, &both, SIZE, width, &on)
            .expect("measure")
            .height
    };
    // The line breaks at the space behind the joiner.
    assert!(lines(width(&both, &on) - 1.0) > lines(1000.0) * 1.5);
    // Narrow enough that the second word has to go to a second line, after the joiner and the space.
    for (text, width) in [
        (both.as_str(), SIZE * 2.0),
        ("\u{647}\u{200D}\u{628}", 1000.0),
    ] {
        let drawn = |style: &TextStyleOptions| {
            shape_pinned_ink_with_style(PINNED_FONT_ID, text, SIZE, width, 0.0, 0.0, style)
                .expect("shape")
                .contours
        };
        let measured = |style: &TextStyleOptions| {
            let found =
                measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, width, style)
                    .expect("measure");
            (found.width, found.height)
        };
        assert_eq!(measured(&on), measured(&off), "{text:?}");
        assert_eq!(drawn(&on), drawn(&off), "{text:?}");
    }
}
