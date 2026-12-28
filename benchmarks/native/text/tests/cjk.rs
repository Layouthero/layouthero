//! Japanese and Korean letters (`text.cjk.1`) with the box test font of `scripts/fonts/make-test-fonts.mjs`.
//! The engine keeps one file per language and weight for its life, so every test hands over the same ones.
//! The Korean Bold is never handed over: it is the file that is missing.

use lh_text::{
    PINNED_FONT_ID, ShapedInkReport, TextLanguage, TextSpan, TextStyleOptions, cjk_fonts_for,
    has_cjk_font, measure_pinned_paragraph_with_style, register_cjk_font,
    shape_pinned_ink_with_style,
};

const BOXES: &[u8] = include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-cjk.ttf");
const SIZE: f32 = 32.0;
const BOLD: &str = lh_core::INTER_BOLD_FONT_ID;

fn fonts() {
    register_cjk_font(TextLanguage::Ja, 400, BOXES).expect("ja");
    register_cjk_font(TextLanguage::Ja, 700, BOXES).expect("ja bold");
    register_cjk_font(TextLanguage::Ko, 400, BOXES).expect("ko");
}

fn in_document(language: TextLanguage) -> TextStyleOptions {
    fonts();
    TextStyleOptions::default().with_cjk(Some(language))
}

fn ink(font: &str, text: &str, style: &TextStyleOptions) -> ShapedInkReport {
    shape_pinned_ink_with_style(font, text, SIZE, 1000.0, 0.0, 0.0, style).expect("shape")
}

/// The CJK faces that drew something.
fn faces(report: &ShapedInkReport) -> Vec<&str> {
    let mut faces: Vec<&str> = report
        .fallbacks
        .iter()
        .map(|used| used.font_id.as_str())
        .filter(|id| id.starts_with("cjk-"))
        .collect();
    faces.sort_unstable();
    faces
}

fn missing(report: &ShapedInkReport) -> usize {
    report
        .missing_glyphs
        .as_ref()
        .map_or(0, |missing| missing.count)
}

#[test]
fn without_the_switch_the_letters_are_boxes_as_before() {
    fonts();
    let report = ink(PINNED_FONT_ID, "漢字", &TextStyleOptions::default());
    assert_eq!((faces(&report), missing(&report)), (vec![], 2));
    assert!(report.cjk_glyphs.is_empty());
}

#[test]
fn the_face_comes_from_the_layer_then_its_letters_then_the_document() {
    let style = in_document(TextLanguage::Ko);
    for (text, layer, face) in [
        ("漢字", None, "cjk-ko-400"),
        ("漢字かな", None, "cjk-ja-400"),
        ("漢字", Some("ja"), "cjk-ja-400"),
        ("かな", Some("ko"), "cjk-ko-400"),
    ] {
        let report = ink(PINNED_FONT_ID, text, &style.clone().with_language(layer));
        assert_eq!(faces(&report), [face], "{text} {layer:?}");
        assert_eq!(missing(&report), 0, "{text}");
    }
    let report = ink(PINNED_FONT_ID, "한글", &in_document(TextLanguage::Ja));
    assert_eq!(faces(&report), ["cjk-ko-400"]);
}

#[test]
fn the_layers_own_face_comes_first_and_bold_takes_the_bold_file() {
    let style = in_document(TextLanguage::Ja);
    let report = ink(PINNED_FONT_ID, "AB 漢", &style);
    assert_eq!(faces(&report), ["cjk-ja-400"]);
    let glyphs: usize = report.cjk_glyphs.iter().map(|used| used.glyphs.len()).sum();
    assert_eq!(
        glyphs, 1,
        "the Latin letters are Inter's: {:?}",
        report.cjk_glyphs
    );
    assert_eq!(faces(&ink(BOLD, "漢", &style)), ["cjk-ja-700"]);
    let styled = TextStyleOptions {
        spans: vec![TextSpan {
            start: 3,
            end: 6,
            font_id: Some(BOLD.to_string()),
            ..TextSpan::default()
        }],
        ..style
    };
    let report = ink(PINNED_FONT_ID, "漢字", &styled);
    assert_eq!(faces(&report), ["cjk-ja-400", "cjk-ja-700"]);
}

#[test]
fn a_missing_file_or_letter_is_not_replaced_by_another_language() {
    let style = in_document(TextLanguage::Ko);
    assert!(!has_cjk_font(TextLanguage::Ko, 700));
    let report = ink(BOLD, "漢字", &style);
    assert_eq!((faces(&report), missing(&report)), (vec![], 2));
    assert_eq!(
        cjk_fonts_for(BOLD, "漢字", &style),
        [(TextLanguage::Ko, 700)]
    );
    assert_eq!(cjk_fonts_for(PINNED_FONT_ID, "Latin", &style), []);
    let report = ink(PINNED_FONT_ID, "漢龜", &style);
    assert_eq!(missing(&report), 1);
}

#[test]
fn an_ideographic_space_is_one_wide_letter_of_the_cjk_font() {
    let style = in_document(TextLanguage::Ja);
    let width = |text: &str| {
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, 1000.0, &style)
            .expect("measure")
            .width
    };
    let report = ink(PINNED_FONT_ID, "a\u{3000}b", &style);
    assert_eq!(missing(&report), 0);
    let box_width = |ch: char| ((300 + (u32::from(ch) % 9) * 40 + 80) as f32) * SIZE / 1000.0;
    let own = width("a") + width("b");
    assert!((width("a\u{3000}b") - own - box_width('\u{3000}')).abs() < 0.01);
}

#[test]
fn the_files_that_are_loaded_are_part_of_the_style() {
    // A shaped text is kept by its style: one shaped before a file arrived must not answer after.
    let style = in_document(TextLanguage::Ja);
    assert_eq!(style.cjk.expect("cjk").loaded, 0b0111);
}

/// The lines of `text` in a box as wide as `room` is written, and a little more.
fn lines(text: &str, room: &str, style: &TextStyleOptions) -> Vec<String> {
    let measure = |text: &str, width: f32| {
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, width, style)
            .expect("measure")
    };
    let width = measure(room, f32::INFINITY).width + 0.5;
    measure(text, width)
        .lines
        .iter()
        .map(|line| text[line.start..line.end].to_string())
        .collect()
}

#[test]
fn a_line_ends_between_letters_but_not_where_a_browser_would_not_end_it() {
    let style = in_document(TextLanguage::Ja);
    for (text, room, expected) in [
        // Nothing closing, small or repeating begins a line.
        ("かな。", "な。", &["か", "な。"][..]),
        ("かかっ", "かっ", &["か", "かっ"]),
        ("かかー", "かー", &["か", "かー"]),
        ("かか々", "か々", &["か", "か々"]),
        // Nothing opening ends one.
        ("か「か", "「か", &["か", "「か"]),
        // A Latin word between them stays whole and moves down.
        ("漢字Hello", "Hello", &["漢字", "Hello"]),
        ("Hello漢字", "Hello", &["Hello", "漢字"]),
        // Korean breaks between syllables as well as at spaces.
        ("한글 안녕", "한글 안", &["한글 안", "녕"]),
    ] {
        assert_eq!(lines(text, room, &style), expected, "{text}");
    }
    // A document without the switch breaks as before: anywhere in a word that is too long.
    fonts();
    let plain = TextStyleOptions::default();
    assert_eq!(lines("한글 안녕", "한글 안", &plain), ["한글", "안녕"]);
}

#[test]
fn a_justified_line_grows_between_japanese_letters_and_not_between_korean_ones() {
    let left_edges = |text: &str, width: f32, justify: bool, language| {
        let style = in_document(language).with_paragraph(lh_text::ParagraphOptions {
            justify,
            ..lh_text::ParagraphOptions::default()
        });
        let report =
            shape_pinned_ink_with_style(PINNED_FONT_ID, text, SIZE, width, 0.0, 0.0, &style)
                .expect("shape");
        // One box per letter; those of the first line.
        report
            .contours
            .iter()
            .filter(|points| points.iter().all(|point| point.1 < SIZE * 1.2))
            .map(|points| {
                points
                    .iter()
                    .fold(f32::MAX, |left, point| left.min(point.0))
            })
            .collect::<Vec<_>>()
    };
    for (text, language, grows) in [
        ("かかかかかか", TextLanguage::Ja, 5.0),
        ("한한한한한한", TextLanguage::Ko, 0.0),
    ] {
        let style = in_document(language);
        let three = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            &text[..9],
            SIZE,
            f32::INFINITY,
            &style,
        )
        .expect("measure")
        .width;
        let plain = left_edges(text, three + 10.0, false, language);
        let justified = left_edges(text, three + 10.0, true, language);
        assert_eq!((plain.len(), justified.len()), (3, 3), "{text}");
        let moved: Vec<f32> = plain.iter().zip(&justified).map(|(a, b)| b - a).collect();
        for (index, moved) in moved.iter().enumerate() {
            assert!(
                (moved - grows * index as f32).abs() < 0.01,
                "{text} {moved}"
            );
        }
    }
}

#[test]
fn a_digit_or_a_bracket_after_a_japanese_letter_stays_in_the_layers_own_face() {
    // As in a browser: the first face of the list that has the letter, also behind one that does not.
    let style = in_document(TextLanguage::Ja);
    for style in [style.clone(), style.clone().with_emoji(true)] {
        let report = ink(PINNED_FONT_ID, "漢1)?", &style);
        let glyphs: usize = report.cjk_glyphs.iter().map(|used| used.glyphs.len()).sum();
        assert_eq!(
            (glyphs, missing(&report)),
            (1, 0),
            "{:?}",
            report.cjk_glyphs
        );
    }
    // A space too: a line is as wide as its words and the spaces of the layer's own face.
    let width = |text: &str, style: &TextStyleOptions| {
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, 1000.0, style)
            .expect("measure")
            .width
    };
    for style in [style.clone(), style.with_emoji(true)] {
        let space = width("a b", &style) - width("ab", &style);
        for text in ["한 한", "한 a", "a 한"] {
            let (left, right) = text.split_once(' ').expect("two words");
            let words = width(left, &style) + width(right, &style);
            assert!((width(text, &style) - words - space).abs() < 0.01, "{text}");
        }
    }
}
