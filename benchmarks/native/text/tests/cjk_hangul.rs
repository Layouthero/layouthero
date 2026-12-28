//! A Japanese file has no Hangul. Hangul of a Japanese text is drawn from the Korean file of the same weight,
//! as it has no Japanese shapes to lose. A binary of its own: the engine keeps one file per language and
//! weight for its life, and here the Japanese one is a file without Hangul (Inter).

use lh_text::{
    PINNED_FONT_BYTES, PINNED_FONT_ID, TextLanguage, TextStyleOptions, cjk_fonts_for,
    register_cjk_font, shape_pinned_ink_with_style,
};

const BOXES: &[u8] = include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-cjk.ttf");

fn japanese() -> TextStyleOptions {
    register_cjk_font(TextLanguage::Ja, 400, PINNED_FONT_BYTES).expect("ja");
    register_cjk_font(TextLanguage::Ko, 400, BOXES).expect("ko");
    TextStyleOptions::default()
        .with_cjk(Some(TextLanguage::Ja))
        .with_language(Some("ja"))
}

#[test]
fn hangul_of_a_japanese_text_comes_from_the_korean_file() {
    let style = japanese();
    let report =
        shape_pinned_ink_with_style(PINNED_FONT_ID, "a 한글", 32.0, 1000.0, 0.0, 0.0, &style)
            .expect("shape");
    assert_eq!(
        report
            .missing_glyphs
            .as_ref()
            .map_or(0, |missing| missing.count),
        0
    );
    assert!(
        report
            .fallbacks
            .iter()
            .any(|used| used.font_id == "cjk-ko-400")
    );
    assert_eq!(
        cjk_fonts_for(PINNED_FONT_ID, "a 한글", &style),
        [(TextLanguage::Ko, 400)]
    );
    assert_eq!(
        cjk_fonts_for(PINNED_FONT_ID, "漢 한", &style),
        [(TextLanguage::Ja, 400), (TextLanguage::Ko, 400)]
    );
}
