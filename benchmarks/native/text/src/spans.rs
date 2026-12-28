//! Parts of a text with a style of their own (`text.runs.1`).
//!
//! A span changes what is shaped (face, size) or only how the result is painted (paint group, lines, link).
//! Shaping runs are cut where the face or the size changes, never for paint, so ligatures and joined letters
//! stay across a change of colour. A cluster has the style of its first letter.

use lh_core::{BaseFace, ProjectFont, StyledRange, TextCase, TextColor, TextPosition, run_face};
use serde::{Deserialize, Serialize};

/// A part of a text. `start..end` are bytes of the text; spans are sorted and do not overlap.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TextSpan {
    pub start: usize,
    pub end: usize,
    /// Face of the span. `None`: the face of the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_id: Option<String>,
    /// Size in CSS px. `None`: the size of the text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f32>,
    /// Number of the paint of the span's outlines; 0 is the paint of the text.
    #[serde(default)]
    pub paint: u16,
    #[serde(default)]
    pub underline: bool,
    #[serde(default)]
    pub strikethrough: bool,
    /// How far the baseline of the span stands above that of its line, in px: superscript and subscript.
    #[serde(default)]
    pub rise: f32,
    /// Of the underline, in px. `None`: as the size says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_thickness: Option<f32>,
    /// From the baseline of the span down to the top of its underline, in px. `None`: as the size says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_offset: Option<f32>,
    /// Number of the paint of the underline. `None`: that of the letters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_paint: Option<u16>,
    /// Number of the link the span belongs to; 0: none.
    #[serde(default)]
    pub link: u16,
}

/// Where a link stands, one box per line and visual piece.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LinkBox {
    pub link: u16,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Lines under and through letters follow from the size by one rule, which the exports state in CSS too.
#[must_use]
pub fn decoration_thickness(font_size: f32) -> f32 {
    (font_size / 16.0).round().max(1.0)
}

/// Top of the underline below the baseline.
#[must_use]
pub fn underline_offset(font_size: f32) -> f32 {
    (font_size / 9.0).round().max(1.0)
}

/// Middle of the strikethrough above the baseline.
#[must_use]
pub fn strikethrough_rise(font_size: f32) -> f32 {
    font_size * 0.3
}

/// The size of superscript or subscript letters and how far their baseline stands above that of the line.
#[must_use]
pub fn script_box(size: f32, position: TextPosition) -> (f32, f32) {
    let rise = match position {
        TextPosition::Super => (size / 3.0).round().max(1.0),
        TextPosition::Sub => -(size / 6.0).round().max(1.0),
    };
    ((size * 2.0 / 3.0).round().max(1.0), rise)
}

/// The same letters as `WORD_BREAKS` in `textRuns.ts`.
fn starts_word(before: Option<char>) -> bool {
    before.is_none_or(|c| {
        c.is_whitespace()
            || "-/([{\u{2013}\u{2014}\u{2018}\u{201a}\u{201c}\u{201e}\u{ab}\"".contains(c)
    })
}

/// The letters as the cases of the ranges have them drawn, and the byte of each character in them (with the end
/// behind the last one). The case follows the rules of the browsers, without a language.
fn cased(characters: &str, runs: &[StyledRange]) -> (String, Vec<usize>) {
    let letters: Vec<char> = characters.chars().collect();
    let mut shown = String::with_capacity(characters.len());
    let mut bytes = Vec::with_capacity(letters.len() + 1);
    let mut next = 0;
    for (position, &letter) in letters.iter().enumerate() {
        bytes.push(shown.len());
        while runs.get(next).is_some_and(|run| run.end <= position) {
            next += 1;
        }
        let case = runs
            .get(next)
            .filter(|run| run.start <= position)
            .and_then(|run| run.style.case);
        let before = position.checked_sub(1).map(|at| letters[at]);
        match case {
            Some(TextCase::Upper) => shown.extend(letter.to_uppercase()),
            // A capital sigma at the end of a word has its own small form.
            Some(TextCase::Lower)
                if letter == '\u{3a3}'
                    && before.is_some_and(char::is_alphabetic)
                    && !letters.get(position + 1).is_some_and(|c| c.is_alphabetic()) =>
            {
                shown.push('\u{3c2}');
            }
            Some(TextCase::Lower) => shown.extend(letter.to_lowercase()),
            Some(TextCase::Title) if starts_word(before) && letter.is_alphabetic() => {
                shown.extend(letter.to_uppercase());
            }
            _ => shown.push(letter),
        }
    }
    bytes.push(shown.len());
    (shown, bytes)
}

/// The ranges of a text as the shaper takes them, with what the numbers of the spans stand for.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ResolvedRuns {
    /// The bytes of the spans are in `shown` where the case of a range changes the letters.
    pub spans: Vec<TextSpan>,
    /// The letters to draw, when they are not those of the text.
    pub shown: Option<String>,
    /// Paint `n` of a span is `colors[n - 1]`.
    pub colors: Vec<TextColor>,
    /// Link `n` of a span is `links[n - 1]`.
    pub links: Vec<String>,
    /// Families that have no italic (`true`) or no upright face (`false`) a range asks for.
    pub no_italic: Vec<(String, bool)>,
    /// Families a range names that are neither bundled nor in the project.
    pub no_family: Vec<String>,
}

fn number<T: PartialEq + Clone>(list: &mut Vec<T>, value: &T) -> u16 {
    let at = list.iter().position(|known| known == value);
    let at = at.unwrap_or_else(|| {
        list.push(value.clone());
        list.len() - 1
    });
    u16::try_from(at + 1).unwrap_or(u16::MAX)
}

fn once<T: PartialEq>(list: &mut Vec<T>, value: T) {
    if !list.contains(&value) {
        list.push(value);
    }
}

/// Turn the ranges of `characters` into spans. `own_face` is the face the text is shaped with, `base` its
/// family and weight and `size` its size; a range that ends up with that face keeps the shaping run whole.
#[must_use]
pub fn resolve_runs(
    characters: &str,
    runs: &[StyledRange],
    own_face: &str,
    base: &BaseFace,
    size: f32,
    fonts: &[ProjectFont],
) -> ResolvedRuns {
    let mut out = ResolvedRuns::default();
    if runs.is_empty() {
        return out;
    }
    let (shown, bytes) = cased(characters, runs);
    out.shown = (shown != characters).then_some(shown);
    let byte = |position: usize| bytes[position.min(bytes.len() - 1)];
    for run in runs {
        let style = &run.style;
        let found = run_face(style, base, fonts);
        let family = || {
            style
                .font_family
                .clone()
                .unwrap_or_else(|| base.family.clone())
        };
        if found.italic_missing {
            once(
                &mut out.no_italic,
                (family(), style.italic.unwrap_or(false)),
            );
        }
        if found.family_missing && style.font_family.is_some() {
            once(&mut out.no_family, family());
        }
        out.spans.push(TextSpan {
            start: byte(run.start),
            end: byte(run.end),
            font_id: found.face.filter(|face| face != own_face),
            font_size: style
                .position
                .map(|position| script_box(style.font_size.unwrap_or(size), position).0)
                .or(style.font_size),
            rise: style.position.map_or(0.0, |position| {
                script_box(style.font_size.unwrap_or(size), position).1
            }),
            underline_thickness: style.underline_thickness,
            underline_offset: style.underline_offset,
            underline_paint: style
                .underline_color
                .map(|color| number(&mut out.colors, &color)),
            paint: style
                .color
                .map_or(0, |color| number(&mut out.colors, &color)),
            underline: style.underline,
            strikethrough: style.strikethrough,
            link: style
                .link
                .as_ref()
                .map_or(0, |link| number(&mut out.links, link)),
        });
    }
    out
}

/// A stretch of a line with one line under or through it, or one link.
#[derive(Debug, Clone, Copy)]
struct Mark {
    /// Paint of the line, or the number of the link.
    number: u16,
    /// Top of the line below the baseline of the line of text.
    top: f32,
    thickness: f32,
    start: f32,
    end: f32,
}

/// Add `[start, start + width]` to the last mark when it goes on with the same look.
fn extend(marks: &mut Vec<Mark>, mark: Mark) {
    match marks.last_mut() {
        Some(last)
            if last.number == mark.number
                && last.top.to_bits() == mark.top.to_bits()
                && last.thickness.to_bits() == mark.thickness.to_bits()
                && (mark.start - last.end).abs() < 0.5 =>
        {
            last.end = mark.end;
        }
        _ => marks.push(mark),
    }
}

/// The lines and links of one visual line, from its glyphs in visual order.
#[derive(Debug, Default)]
pub(crate) struct LineMarks {
    under: Vec<Mark>,
    through: Vec<Mark>,
    links: Vec<Mark>,
}

impl LineMarks {
    pub(crate) fn add(&mut self, span: &TextSpan, size: f32, start: f32, width: f32) {
        let mark = |number, top, thickness| Mark {
            number,
            top,
            thickness,
            start,
            end: start + width,
        };
        if span.underline {
            let top = span
                .underline_offset
                .unwrap_or_else(|| underline_offset(size));
            let thickness = span
                .underline_thickness
                .unwrap_or_else(|| decoration_thickness(size));
            let paint = span.underline_paint.unwrap_or(span.paint);
            extend(&mut self.under, mark(paint, top - span.rise, thickness));
        }
        if span.strikethrough {
            let thickness = decoration_thickness(size);
            let top = -strikethrough_rise(size) - thickness / 2.0 - span.rise;
            extend(&mut self.through, mark(span.paint, top, thickness));
        }
        if span.link != 0 {
            extend(&mut self.links, mark(span.link, 0.0, 0.0));
        }
    }
}

type Contour = Vec<(f32, f32)>;

/// The paint of a contour of an emoji in a color of its own: this bit and the number of the color
/// in the report's `palette`.
pub const EMOJI_COLOR: u16 = 0x8000;
/// The paint of a contour of an emoji in the color of its text: this bit and the paint of the span.
pub const EMOJI_TEXT: u16 = 0x4000;

fn bar(mark: &Mark, baseline: f32) -> Contour {
    let top = baseline + mark.top;
    let bottom = top + mark.thickness;
    vec![
        (mark.start, top),
        (mark.end, top),
        (mark.end, bottom),
        (mark.start, bottom),
    ]
}

/// The outlines of a whole text: underlines first, then letters, then strikethroughs, so lines
/// stack as in a browser.
#[derive(Debug, Default)]
pub(crate) struct InkCollector {
    under: Vec<(u16, Contour)>,
    letters: Vec<(u16, Contour)>,
    through: Vec<(u16, Contour)>,
    pub(crate) links: Vec<LinkBox>,
    /// The colors of the emoji drawn, red, green, blue, alpha, each once.
    pub(crate) palette: Vec<[u8; 4]>,
    emoji: bool,
    /// The glyphs taken from each Japanese or Korean file.
    pub(crate) cjk:
        std::collections::BTreeMap<(crate::TextLanguage, u16), std::collections::BTreeSet<u16>>,
}

impl InkCollector {
    pub(crate) fn cjk_glyph(&mut self, file: (crate::TextLanguage, u16), glyph: u16) {
        self.cjk.entry(file).or_default().insert(glyph);
    }

    /// A layer of an emoji. `color` is its own color; `None`: that of the text, `span`.
    pub(crate) fn layer(&mut self, color: Option<[u8; 4]>, span: u16, contours: Vec<Contour>) {
        let paint = match color {
            Some(color) => {
                let at = self.palette.iter().position(|&known| known == color);
                let at = at.unwrap_or_else(|| {
                    self.palette.push(color);
                    self.palette.len() - 1
                });
                EMOJI_COLOR | u16::try_from(at).unwrap_or(0)
            }
            None => EMOJI_TEXT | span,
        };
        self.emoji = true;
        self.glyph(paint, contours);
    }

    pub(crate) fn glyph(&mut self, paint: u16, contours: Vec<Contour>) {
        self.letters
            .extend(contours.into_iter().map(|contour| (paint, contour)));
    }

    pub(crate) fn marks(&mut self, line: &LineMarks, baseline: f32, top: f32, height: f32) {
        for mark in &line.under {
            self.under.push((mark.number, bar(mark, baseline)));
        }
        for mark in &line.through {
            self.through.push((mark.number, bar(mark, baseline)));
        }
        self.links.extend(line.links.iter().map(|mark| LinkBox {
            link: mark.number,
            x: mark.start,
            y: top,
            width: mark.end - mark.start,
            height,
        }));
    }

    /// The contours in drawing order and, when asked, the paint of each.
    pub(crate) fn finish(&mut self, with_paints: bool) -> (Vec<Contour>, Vec<u16>) {
        let mut contours = Vec::new();
        let mut paints = Vec::new();
        // Emoji are told from letters by their paint.
        let with_paints = with_paints || self.emoji;
        let all = std::mem::take(&mut self.under)
            .into_iter()
            .chain(std::mem::take(&mut self.letters))
            .chain(std::mem::take(&mut self.through));
        for (paint, contour) in all {
            contours.push(contour);
            if with_paints {
                paints.push(paint);
            }
        }
        (contours, paints)
    }
}

/// The key of spans for the measure and shape caches.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub(crate) struct SpanKey {
    start: usize,
    end: usize,
    font_id: Option<String>,
    font_size_bits: Option<u32>,
    paint: u16,
    lines: (bool, bool),
    rise_bits: u32,
    underline: (Option<u32>, Option<u32>, Option<u16>),
    link: u16,
}

pub(crate) fn span_keys(spans: &[TextSpan]) -> Vec<SpanKey> {
    spans
        .iter()
        .map(|span| SpanKey {
            start: span.start,
            end: span.end,
            font_id: span.font_id.clone(),
            font_size_bits: span.font_size.map(f32::to_bits),
            paint: span.paint,
            lines: (span.underline, span.strikethrough),
            rise_bits: span.rise.to_bits(),
            underline: (
                span.underline_thickness.map(f32::to_bits),
                span.underline_offset.map(f32::to_bits),
                span.underline_paint,
            ),
            link: span.link,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use crate::{
        PINNED_ARABIC_FONT_ID, PINNED_FONT_ID, TextSpan, TextStyleOptions,
        measure_pinned_paragraph_with_style, shape_pinned_ink_with_style,
    };

    type Contours = Vec<Vec<(f32, f32)>>;

    fn span(start: usize, end: usize) -> TextSpan {
        TextSpan {
            start,
            end,
            ..TextSpan::default()
        }
    }

    fn styled(spans: Vec<TextSpan>) -> TextStyleOptions {
        TextStyleOptions::default().with_spans(spans)
    }

    fn ink(font: &str, text: &str, style: &TextStyleOptions) -> crate::ShapedInkReport {
        shape_pinned_ink_with_style(font, text, 32.0, 1000.0, 0.0, 0.0, style).expect("shape")
    }

    fn bounds(contours: &Contours) -> (f32, f32, f32, f32) {
        let points = contours.iter().flatten();
        points.fold(
            (f32::MAX, f32::MAX, f32::MIN, f32::MIN),
            |(left, top, right, bottom), &(x, y)| {
                (left.min(x), top.min(y), right.max(x), bottom.max(y))
            },
        )
    }

    #[test]
    fn ranges_become_spans_of_bytes_with_numbered_colours_and_links() {
        use lh_core::{BaseFace, RunStyle, StyledRange, TextColor};
        let red = TextColor {
            r: 200,
            g: 0,
            b: 0,
            a: 255,
        };
        let run = |start, end, style| StyledRange { start, end, style };
        let style = RunStyle::default;
        let base = BaseFace {
            family: "Inter".to_string(),
            weight: 400,
        };
        let out = crate::resolve_runs(
            "za\u{17c}\u{f3}\u{142}\u{107} abc",
            &[
                run(
                    0,
                    6,
                    RunStyle {
                        color: Some(red),
                        font_weight: Some(700),
                        ..style()
                    },
                ),
                run(
                    7,
                    8,
                    RunStyle {
                        italic: Some(true),
                        color: Some(red),
                        ..style()
                    },
                ),
                run(
                    8,
                    10,
                    RunStyle {
                        font_weight: Some(400),
                        link: Some("tel:1".into()),
                        ..style()
                    },
                ),
            ],
            PINNED_FONT_ID,
            &base,
            16.0,
            &[],
        );
        assert_eq!((out.spans[0].start, out.spans[0].end), (0, 10));
        assert_eq!((out.spans[1].start, out.spans[1].end), (11, 12));
        assert_eq!(
            out.spans[0].font_id.as_deref(),
            Some(lh_core::INTER_BOLD_FONT_ID)
        );
        // The face of the text needs no chain of its own.
        assert_eq!(out.spans[2].font_id, None);
        assert_eq!(out.colors, vec![red]);
        assert_eq!(
            (out.spans[0].paint, out.spans[1].paint, out.spans[2].paint),
            (1, 1, 0)
        );
        assert_eq!(
            (out.links, out.spans[2].link),
            (vec!["tel:1".to_string()], 1)
        );
        assert_eq!(out.no_italic, vec![("Inter".to_string(), true)]);
    }

    #[test]
    fn a_plain_text_reports_no_paints_and_no_links() {
        let report = ink(PINNED_FONT_ID, "Plain text", &TextStyleOptions::default());
        assert!(report.paints.is_empty());
        assert!(report.links.is_empty());
    }

    #[test]
    fn a_change_of_paint_moves_no_outline() {
        let plain = ink(PINNED_FONT_ID, "affix office", &TextStyleOptions::default());
        let painted = ink(
            PINNED_FONT_ID,
            "affix office",
            &styled(vec![TextSpan {
                paint: 1,
                ..span(2, 8)
            }]),
        );
        assert_eq!(painted.contours, plain.contours);
        assert_eq!(painted.paints.len(), painted.contours.len());
        assert!(painted.paints.contains(&0) && painted.paints.contains(&1));
    }

    #[test]
    fn arabic_stays_joined_across_a_change_of_paint() {
        let text = "\u{628}\u{628}\u{628}\u{628}";
        let plain = ink(PINNED_ARABIC_FONT_ID, text, &TextStyleOptions::default());
        let painted = ink(
            PINNED_ARABIC_FONT_ID,
            text,
            &styled(vec![TextSpan {
                paint: 1,
                ..span(4, 6)
            }]),
        );
        assert_eq!(painted.contours, plain.contours);
    }

    #[test]
    fn a_larger_letter_makes_its_line_taller_and_shares_the_baseline() {
        let text = "small big";
        let style = styled(vec![TextSpan {
            font_size: Some(64.0),
            ..span(6, 9)
        }]);
        let plain = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            text,
            32.0,
            1000.0,
            &TextStyleOptions::default(),
        )
        .expect("plain");
        let mixed = measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, 32.0, 1000.0, &style)
            .expect("mixed");
        assert!((mixed.height - plain.height * 2.0).abs() < 0.01);
        assert!((mixed.lines[0].baseline_y - plain.lines[0].baseline_y * 2.0).abs() < 0.01);
        assert!(mixed.width > plain.width);
        // "small" stands on the lower baseline, "l" reaching it.
        let ink = ink(PINNED_FONT_ID, text, &style);
        let lowest = bounds(&ink.contours).3;
        assert!(lowest >= mixed.lines[0].baseline_y);
    }

    #[test]
    fn a_heavier_face_changes_only_its_own_letters() {
        let text = "aa mm";
        let plain = ink(PINNED_FONT_ID, text, &TextStyleOptions::default());
        let bold = ink(
            PINNED_FONT_ID,
            text,
            &styled(vec![TextSpan {
                font_id: Some(lh_core::INTER_BOLD_FONT_ID.to_string()),
                ..span(3, 5)
            }]),
        );
        let first = |contours: &Contours| {
            contours
                .iter()
                .filter(|contour| contour.iter().all(|point| point.0 < 36.0))
                .cloned()
                .collect::<Vec<_>>()
        };
        assert_eq!(first(&plain.contours), first(&bold.contours));
        assert_ne!(plain.contours, bold.contours);
    }

    #[test]
    fn an_underline_is_a_box_below_the_baseline_over_its_letters() {
        let text = "one two";
        let plain = ink(PINNED_FONT_ID, text, &TextStyleOptions::default());
        let under = ink(
            PINNED_FONT_ID,
            text,
            &styled(vec![TextSpan {
                underline: true,
                ..span(4, 7)
            }]),
        );
        assert_eq!(under.contours.len(), plain.contours.len() + 1);
        let line = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            text,
            32.0,
            1000.0,
            &TextStyleOptions::default(),
        )
        .expect("measure");
        let baseline = line.lines[0].baseline_y;
        // Underlines come first, so the letters are drawn over them.
        let (left, top, right, bottom) = bounds(&under.contours[..1].to_vec());
        assert!((top - (baseline + 4.0)).abs() < 0.01, "{top} {baseline}");
        assert!((bottom - top - 2.0).abs() < 0.01);
        assert!((right - line.width).abs() < 0.01);
        assert!(left > line.width / 2.0 - 10.0);
    }

    #[test]
    fn a_link_reports_one_box_per_line() {
        let text = "go here\nand here";
        let report = ink(
            PINNED_FONT_ID,
            text,
            &styled(vec![TextSpan {
                link: 1,
                ..span(3, 11)
            }]),
        );
        assert_eq!(report.links.len(), 2);
        assert!(
            report
                .links
                .iter()
                .all(|link| link.link == 1 && link.width > 0.0)
        );
        assert!(report.links[1].y > report.links[0].y);
    }

    fn resolved(text: &str, style: lh_core::RunStyle, end: usize) -> crate::ResolvedRuns {
        let base = lh_core::BaseFace {
            family: "Inter".into(),
            weight: 400,
        };
        let run = lh_core::StyledRange {
            start: 0,
            end,
            style,
        };
        crate::resolve_runs(text, &[run], PINNED_FONT_ID, &base, 30.0, &[])
    }

    #[test]
    fn a_case_changes_the_letters_drawn_and_the_bytes_of_the_spans() {
        use lh_core::{RunStyle, TextCase};
        let cased = |case| RunStyle {
            case: Some(case),
            ..RunStyle::default()
        };
        let upper = resolved(
            "stra\u{df}e za\u{17c}\u{f3}\u{142}\u{107}",
            cased(TextCase::Upper),
            6,
        );
        assert_eq!(
            upper.shown.as_deref(),
            Some("STRASSE za\u{17c}\u{f3}\u{142}\u{107}")
        );
        assert_eq!((upper.spans[0].start, upper.spans[0].end), (0, 7));
        let title = resolved(
            "to be, or-not isn't \u{201e}tak",
            cased(TextCase::Title),
            24,
        );
        assert_eq!(
            title.shown.as_deref(),
            Some("To Be, Or-Not Isn't \u{201e}Tak")
        );
        let lower = resolved("\u{39f}\u{394}\u{39f}\u{3a3} A", cased(TextCase::Lower), 6);
        assert_eq!(
            lower.shown.as_deref(),
            Some("\u{3bf}\u{3b4}\u{3bf}\u{3c2} a")
        );
        assert_eq!(resolved("ABC", cased(TextCase::Upper), 3).shown, None);
        // Drawn as if the letters had been typed so.
        let style = styled(upper.spans.clone()).with_shown(upper.shown.clone());
        assert_eq!(
            ink(
                PINNED_FONT_ID,
                "stra\u{df}e za\u{17c}\u{f3}\u{142}\u{107}",
                &style
            )
            .contours,
            ink(
                PINNED_FONT_ID,
                "STRASSE za\u{17c}\u{f3}\u{142}\u{107}",
                &TextStyleOptions::default()
            )
            .contours
        );
    }

    #[test]
    fn superscript_is_smaller_and_raised_and_its_line_makes_room() {
        use lh_core::TextPosition;
        assert_eq!(crate::script_box(30.0, TextPosition::Super), (20.0, 10.0));
        assert_eq!(crate::script_box(30.0, TextPosition::Sub), (20.0, -5.0));
        let span = |rise: f32| TextSpan {
            font_size: Some(20.0),
            rise,
            underline: true,
            ..span(1, 2)
        };
        let measure = |spans| {
            measure_pinned_paragraph_with_style(PINNED_FONT_ID, "x2", 32.0, 1000.0, &styled(spans))
                .expect("measure")
        };
        let level = measure(vec![span(0.0)]);
        let raised = measure(vec![span(20.0)]);
        assert!(raised.lines[0].baseline_y > level.lines[0].baseline_y);
        assert!(raised.height > level.height);
        // Its underline rides with it: 2 px below its own baseline.
        let report = ink(PINNED_FONT_ID, "x2", &styled(vec![span(20.0)]));
        let (_, top, _, _) = bounds(&report.contours[..1].to_vec());
        assert!(
            (top - (raised.lines[0].baseline_y - 20.0 + 2.0)).abs() < 0.01,
            "{top}"
        );
    }

    #[test]
    fn an_underline_takes_its_own_thickness_offset_and_paint() {
        let under = ink(
            PINNED_FONT_ID,
            "one",
            &styled(vec![TextSpan {
                underline: true,
                underline_thickness: Some(5.0),
                underline_offset: Some(-3.0),
                underline_paint: Some(2),
                paint: 1,
                ..span(0, 3)
            }]),
        );
        let line = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            "one",
            32.0,
            1000.0,
            &TextStyleOptions::default(),
        )
        .expect("measure");
        let (_, top, _, bottom) = bounds(&under.contours[..1].to_vec());
        assert!((top - (line.lines[0].baseline_y - 3.0)).abs() < 0.01);
        assert!((bottom - top - 5.0).abs() < 0.01);
        assert_eq!(under.paints[0], 2);
        assert!(under.paints[1..].iter().all(|paint| *paint == 1));
    }
}
