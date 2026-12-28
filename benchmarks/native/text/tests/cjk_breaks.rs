//! The engine ends the lines of Chinese, Japanese and Korean where Chromium, WebKit and Firefox end them (`text.cjk.1`).
//! `fixtures/cjk_breaks.json` holds what the three did, written by `scripts/v5-e03/measure-cjk-breaks.mjs`.
//!
//! It needs the real fonts, which are not in Git, so it runs only when asked:
//! `node scripts/fonts/fetch-emoji-font.mts` and then
//! `cargo test -p lh-text --test cjk_breaks -- --ignored`.

use lh_text::{
    PINNED_FONT_ID, ParagraphOptions, TextLanguage, TextStyleOptions,
    measure_pinned_paragraph_with_style, register_cjk_font,
};
use std::path::Path;

/// Where one browser does otherwise than the other two, and the engine does as the two: the text, the
/// browser and why. In a text marked as Korean, Chromium lets a line begin with a small kana or a mark of
/// length; WebKit and Firefox keep `line-break: strict` there too, as all three do in Japanese.
const DIFFERENCES: &[(&str, &str)] = &[("kana in a Korean text", "chromium")];
const CHINESE_DIFFERENCES: &[(&str, &str)] = &[
    // WebKit alone ends a line between a colon and an opening quotation mark, and inside a run of
    // ideographic spaces.
    ("zh-Hans curly quotes", "webkit"),
    ("zh-Hant curly quotes", "webkit"),
    ("zh-Hans ideographic spaces", "webkit"),
    ("zh-Hant ideographic spaces", "webkit"),
    // Firefox and WebKit end a line after a solidus in a long Latin word; Chromium does as the engine.
    ("zh-Hans a long Latin word", "firefox"),
    ("zh-Hans a long Latin word", "webkit"),
    ("zh-Hant a long Latin word", "firefox"),
    ("zh-Hant a long Latin word", "webkit"),
    // All three end a line after a hyphen. The engine never does, in English text neither: an older
    // limit, and changing it would move the lines of files that exist.
    ("zh-Hans a hyphenated word", "chromium"),
    ("zh-Hans a hyphenated word", "firefox"),
    ("zh-Hans a hyphenated word", "webkit"),
];

#[derive(serde::Deserialize)]
struct Fixture {
    widths: Vec<f32>,
    texts: Vec<Entry>,
}

#[derive(serde::Deserialize)]
struct Entry {
    name: String,
    lang: String,
    text: String,
    #[serde(default)]
    justify: bool,
    browsers: std::collections::BTreeMap<String, std::collections::BTreeMap<String, Measured>>,
}

#[derive(serde::Deserialize)]
struct Measured {
    lines: Vec<usize>,
}

fn real_fonts() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../apps/web/public/fonts");
    for (language, file) in [
        (TextLanguage::Ja, "cjk-ja-400-dff723ba59d57d13.otf"),
        (TextLanguage::Ko, "cjk-ko-400-69975a0ac8472717.otf"),
        (TextLanguage::ZhHans, "cjk-zh-Hans-400-faa6c9df652116dd.otf"),
        (TextLanguage::ZhHant, "cjk-zh-Hant-400-5bab0cb3c1cf89dd.otf"),
    ] {
        let bytes = std::fs::read(folder.join(file)).unwrap_or_else(|_| {
            panic!("{file} is absent: run node scripts/fonts/fetch-emoji-font.mts first")
        });
        register_cjk_font(language, 400, &bytes).expect("font");
    }
}

/// The code point each line begins with, spaces left out, as the fixture counts them.
fn starts(entry: &Entry, width: f32) -> Vec<usize> {
    let language = TextLanguage::from_tag(&entry.lang).expect("language");
    let style = TextStyleOptions::default()
        .with_line_height(Some(24.0))
        .with_language(Some(entry.lang.as_str()))
        .with_cjk(Some(language))
        .with_paragraph(ParagraphOptions {
            blocks: true,
            justify: entry.justify,
            ..ParagraphOptions::default()
        });
    let metrics =
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, &entry.text, 16.0, width, &style)
            .expect("measure");
    metrics
        .lines
        .iter()
        .map(|line| {
            let blank = entry.text[line.start..]
                .find(|ch: char| !ch.is_whitespace())
                .unwrap_or(0);
            entry.text[..line.start + blank].chars().count()
        })
        .collect()
}

/// The lines of every text of a fixture, at each width, against each browser; `differences` names the
/// texts where a browser is known to differ.
fn compare(json: &str, differences: &[(&str, &str)], texts: usize, widths: usize) {
    real_fonts();
    let fixture: Fixture = serde_json::from_str(json).expect("fixture");
    let mut different = Vec::new();
    let mut named = std::collections::BTreeSet::new();
    let mut compared = 0;
    for entry in &fixture.texts {
        for &width in &fixture.widths {
            let engine = starts(entry, width);
            for (browser, measured) in &entry.browsers {
                let lines = &measured[&format!("{width}")].lines;
                compared += 1;
                if *lines == engine {
                    continue;
                }
                if differences.contains(&(entry.name.as_str(), browser.as_str())) {
                    named.insert((entry.name.as_str(), browser.as_str()));
                } else {
                    different.push(format!(
                        "{} at {width} px, {browser}: {lines:?}, the engine {engine:?}",
                        entry.name
                    ));
                }
            }
        }
    }
    println!("{compared} line lists compared");
    assert!(fixture.texts.len() >= texts && fixture.widths.len() >= widths);
    assert!(different.is_empty(), "{}", different.join("\n"));
    // A difference that is gone is taken off the list.
    assert_eq!(named.len(), differences.len(), "{named:?}");
}

#[test]
#[ignore = "needs the fetched CJK fonts: node scripts/fonts/fetch-emoji-font.mts"]
fn the_lines_end_where_the_browsers_end_them() {
    compare(include_str!("fixtures/cjk_breaks.json"), DIFFERENCES, 12, 3);
}

#[test]
#[ignore = "needs the fetched CJK fonts: node scripts/fonts/fetch-emoji-font.mts"]
fn the_chinese_lines_end_where_the_browsers_end_them() {
    compare(
        include_str!("fixtures/cjk_breaks_chinese.json"),
        CHINESE_DIFFERENCES,
        40,
        5,
    );
}
