//! A text that hugs its content: measured with no width limit, then again at exactly the
//! width that first measure gave, it must keep its lines and its height.
//!
//! The first measure shapes the whole line at once, the second compares a sum of the
//! widths of its words and spaces with the room. The two sums are `f32` in a different
//! order, so the second must not be one last-bit wider than the first.

use lh_core::TextWrap;
use lh_text::{
    PINNED_FONT_ID, ParagraphOptions, TextStyleOptions, measure_pinned_paragraph_with_style,
    register_project_font,
};

const REGULAR: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-regular.ttf");

fn box_font_id() -> String {
    register_project_font(&"aa".repeat(32), REGULAR).unwrap();
    format!("font:{}@400", "aa".repeat(32))
}

struct Variant {
    name: &'static str,
    letter_spacing: Option<f32>,
    wrap: Option<TextWrap>,
}

const VARIANTS: [Variant; 9] = [
    Variant {
        name: "plain",
        letter_spacing: None,
        wrap: None,
    },
    Variant {
        name: "letter-spacing 0.3",
        letter_spacing: Some(0.3),
        wrap: None,
    },
    Variant {
        name: "letter-spacing -0.2",
        letter_spacing: Some(-0.2),
        wrap: None,
    },
    Variant {
        name: "balance",
        letter_spacing: None,
        wrap: Some(TextWrap::Balance),
    },
    Variant {
        name: "pretty",
        letter_spacing: None,
        wrap: Some(TextWrap::Pretty),
    },
    Variant {
        name: "balance, letter-spacing 0.3",
        letter_spacing: Some(0.3),
        wrap: Some(TextWrap::Balance),
    },
    Variant {
        name: "pretty, letter-spacing 0.3",
        letter_spacing: Some(0.3),
        wrap: Some(TextWrap::Pretty),
    },
    Variant {
        name: "balance, letter-spacing -0.2",
        letter_spacing: Some(-0.2),
        wrap: Some(TextWrap::Balance),
    },
    Variant {
        name: "pretty, letter-spacing -0.2",
        letter_spacing: Some(-0.2),
        wrap: Some(TextWrap::Pretty),
    },
];

fn style(variant: &Variant) -> TextStyleOptions {
    TextStyleOptions::default()
        .with_letter_spacing(variant.letter_spacing)
        .with_paragraph(ParagraphOptions {
            blocks: true,
            wrap: variant.wrap,
            ..ParagraphOptions::default()
        })
}

fn measure(
    font_id: &str,
    text: &str,
    size: f32,
    width: f32,
    style: &TextStyleOptions,
) -> lh_text::ParagraphMetrics {
    measure_pinned_paragraph_with_style(font_id, text, size, width, style).unwrap()
}

/// The sum `fit` compares with the room: the widths of the words and spaces, in the
/// order they stand, added one after the other. With `wrap: pretty` the space `pretty_joint`
/// keeps is not a break of its own, so the two words around it are one token, as in `tokens`.
fn fit_sum(font_id: &str, text: &str, size: f32, style: &TextStyleOptions) -> f32 {
    let joint = matches!(style.paragraph.wrap, Some(TextWrap::Pretty))
        .then(|| lh_core::pretty_joint(text))
        .flatten();
    let mut chunks: Vec<(usize, usize)> = Vec::new();
    let mut start = 0usize;
    let mut is_ws: Option<bool> = None;
    for (idx, ch) in text.char_indices() {
        let ws = ch.is_whitespace() && Some(idx) != joint;
        match is_ws {
            Some(prev) if prev == ws => {}
            Some(_) => {
                chunks.push((start, idx));
                start = idx;
                is_ws = Some(ws);
            }
            None => is_ws = Some(ws),
        }
    }
    if let Some(_) = is_ws {
        chunks.push((start, text.len()));
    }
    let mut sum = 0.0_f32;
    for (from, to) in chunks {
        let width = measure(font_id, &text[from..to], size, f32::INFINITY, style).width;
        sum += width;
    }
    sum
}

const SIZES: [f32; 8] = [11.0, 13.0, 14.0, 15.5, 16.0, 17.0, 32.0, 47.3];

const WORDS: [&str; 46] = [
    "ab", "cd", "Total", "1111.10", "Nothing", "is", "set", "aaaa", "bbbb", "cccc", "one", "two",
    "three", "four", "five", "six", "seven", "eight", "nine", "ten", "alpha", "beta", "gamma",
    "delta", "epsilon", "zeta", "hello", "world", "foo", "bar", "baz", "quick", "brown", "fox",
    "jumps", "over", "lazy", "dog", "the", "a", "I", "x", "yy", "zzz", "123", "42",
];

fn generated_strings() -> Vec<String> {
    // A fixed-seed generator, no random crate: the same strings on every run.
    let mut state: u64 = 0x5e_ed_fa_ce_1234_5678;
    let mut next = move |limit: usize| -> usize {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (state >> 33) as usize % limit
    };
    let mut out = Vec::new();
    for _ in 0..256 {
        let count = 1 + next(8);
        let mut words = Vec::with_capacity(count);
        for _ in 0..count {
            words.push(WORDS[next(WORDS.len())]);
        }
        out.push(words.join(" "));
    }
    out
}

#[test]
fn a_hugging_text_keeps_its_lines_at_the_width_it_was_measured() {
    let fonts = [
        ("pinned", PINNED_FONT_ID.to_string()),
        ("box-regular", box_font_id()),
    ];
    let mut strings: Vec<String> = ["ab cd", "Total 1111.10", "Nothing is set", "aaaa bbbb cccc"]
        .iter()
        .map(|text| text.to_string())
        .collect();
    strings.extend(generated_strings());

    let mut cases = 0usize;
    let mut failures: Vec<String> = Vec::new();
    let mut first_five: Vec<String> = Vec::new();
    let mut max_diff = 0.0_f32;

    for (font_name, font_id) in &fonts {
        for variant in &VARIANTS {
            let style = style(variant);
            for text in &strings {
                for &size in &SIZES {
                    cases += 1;
                    let hug = measure(font_id, text, size, f32::INFINITY, &style);
                    let again = measure(font_id, text, size, hug.width, &style);
                    if again.lines.len() == hug.lines.len() && again.height == hug.height {
                        continue;
                    }
                    let sum = fit_sum(font_id, text, size, &style);
                    let diff = sum - hug.width;
                    max_diff = max_diff.max(diff.abs());
                    let report = format!(
                        "font={font_name} variant={} text={text:?} size={size} \
                         hug_width={} (bits {:#010x}) hug_lines={} hug_height={} \
                         again_lines={} again_height={} fit_sum={} (bits {:#010x}) \
                         diff=fit_sum-hug_width={}",
                        variant.name,
                        hug.width,
                        hug.width.to_bits(),
                        hug.lines.len(),
                        hug.height,
                        again.lines.len(),
                        again.height,
                        sum,
                        sum.to_bits(),
                        diff
                    );
                    failures.push(report.clone());
                    if first_five.len() < 5 {
                        first_five.push(report);
                    }
                }
            }
        }
    }

    assert!(
        failures.is_empty(),
        "{} of {cases} cases broke at their hug width (max |fit_sum - hug_width| = {max_diff}); first five:\n{}",
        failures.len(),
        first_five.join("\n")
    );
}

#[test]
fn a_long_hugging_line_at_size_96_stays_one_line() {
    // About 2,000 letters: the rounding of a sum grows with the length of a line, so a flat
    // allowance that is enough for a short line is not enough for this one.
    let text = "aaaa bbbb cccc dddd ".repeat(125).trim_end().to_string();
    let style = style(&Variant {
        name: "plain",
        letter_spacing: None,
        wrap: None,
    });
    for font_id in [PINNED_FONT_ID.to_string(), box_font_id()] {
        let hug = measure(&font_id, &text, 96.0, f32::INFINITY, &style);
        let again = measure(&font_id, &text, 96.0, hug.width, &style);
        assert_eq!(
            (again.lines.len(), again.height),
            (hug.lines.len(), hug.height),
            "{font_id}: hug width {}, hug lines {}, again lines {}, fit_sum {}, diff {}",
            hug.width,
            hug.lines.len(),
            again.lines.len(),
            fit_sum(&font_id, &text, 96.0, &style),
            fit_sum(&font_id, &text, 96.0, &style) - hug.width
        );
    }
}
