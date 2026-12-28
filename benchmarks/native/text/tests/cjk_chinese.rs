//! The pinned Chinese files (`text.cjk.2`): the engine takes them, and only a Chinese text asks for them.
//! The files are not in Git; the test that reads them runs with
//! `cargo test -p lh-text --test cjk_chinese -- --ignored` after `node scripts/fonts/fetch-emoji-font.mts`.

use std::path::Path;

use lh_text::{
    PINNED_FONT_ID, TextLanguage, TextStyleOptions, cjk_fonts_for, has_cjk_font, register_cjk_font,
};

const FILES: [(TextLanguage, u16, &str); 4] = [
    (
        TextLanguage::ZhHans,
        400,
        "cjk-zh-Hans-400-faa6c9df652116dd.otf",
    ),
    (
        TextLanguage::ZhHans,
        700,
        "cjk-zh-Hans-700-c6cb5a93abaa9edc.otf",
    ),
    (
        TextLanguage::ZhHant,
        400,
        "cjk-zh-Hant-400-5bab0cb3c1cf89dd.otf",
    ),
    (
        TextLanguage::ZhHant,
        700,
        "cjk-zh-Hant-700-55420b259eb119bf.otf",
    ),
];

#[test]
#[ignore = "needs the fetched CJK fonts: node scripts/fonts/fetch-emoji-font.mts"]
fn the_pinned_chinese_files_are_taken() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../apps/web/public/fonts");
    for (language, weight, file) in FILES {
        let bytes = std::fs::read(folder.join(file)).unwrap_or_else(|_| {
            panic!("{file} is absent: run node scripts/fonts/fetch-emoji-font.mts first")
        });
        assert!(!has_cjk_font(language, weight));
        register_cjk_font(language, weight, &bytes).unwrap_or_else(|why| panic!("{file}: {why}"));
        assert!(has_cjk_font(language, weight), "{file}");
    }
}

#[test]
fn only_a_chinese_text_asks_for_a_chinese_file() {
    let style = TextStyleOptions::default().with_cjk(Some(TextLanguage::ZhHans));
    let files = |text: &str, language: Option<&str>| {
        cjk_fonts_for(PINNED_FONT_ID, text, &style.clone().with_language(language))
    };
    assert_eq!(files("汉字", None), [(TextLanguage::ZhHans, 400)]);
    assert_eq!(
        files("漢字", Some("zh-Hant")),
        [(TextLanguage::ZhHant, 400)]
    );
    assert_eq!(files("漢字", Some("ja")), [(TextLanguage::Ja, 400)]);
    // Kana stand in the Chinese file; Hangul does not, and comes from the Korean one.
    assert_eq!(files("鲜の味", None), [(TextLanguage::ZhHans, 400)]);
    assert_eq!(
        files("汉字한", None),
        [(TextLanguage::ZhHans, 400), (TextLanguage::Ko, 400)]
    );
    let japanese = TextStyleOptions::default().with_cjk(Some(TextLanguage::Ja));
    assert_eq!(
        cjk_fonts_for(PINNED_FONT_ID, "汉字かな", &japanese),
        [(TextLanguage::Ja, 400)]
    );
}
