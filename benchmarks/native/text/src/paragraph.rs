//! Lines of a text and where they stand (`text.paragraph.2`), with the items of its lists (`text.lists.1`).
//! A line limit cuts the lines here; the sign that ends the last one is drawn with them.
//!
//! A paragraph is what stands between line feeds. Measuring and drawing take their lines from [`lay_out`], so a
//! box that hugs is as large as what is drawn in it. Without [`ParagraphOptions`] the lines are those of a text
//! without paragraph fields, unchanged.

use crate::{
    ShapeOpts, Shaper, TextError, breaks::may_break, is_cluster_extension, logical_advances,
    measure_logical_slice, trim_paragraph_separator,
};
use lh_core::{TextVerticalAlign, TextWrap, pretty_joint};
use serde::{Deserialize, Serialize};
use sigilbuzz::BidiParagraph;
use std::ops::Range;

/// A forced line break inside a paragraph (Shift+Enter). It breaks only in a text whose paragraphs are blocks.
pub const LINE_BREAK: char = '\u{2028}';

/// Em between a marker and the text of its item.
pub(crate) const AFTER_MARKER_EM: f32 = 0.4;
/// What a text cut by its line limit ends with.
pub(crate) const ELLIPSIS: &str = "\u{2026}";
/// Most lines a paragraph is balanced with, as in a browser.
const BALANCED_LINES: usize = 6;
/// Rounding allowance for a line limit: a sum of word widths and the whole-line width are `f32` in a different order, so a line exactly as wide as its box can sum a last bit wider.
const ROUNDING: f32 = 1e-5;

/// A paragraph that is an item of a list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListItem {
    /// The bullet or the number as it is written.
    pub marker: String,
    /// Em the text of the item starts further in: its own list and those around it.
    pub indent: f32,
}

/// What a layer says about its paragraphs. The default changes nothing.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ParagraphOptions {
    /// Each paragraph is a block: [`LINE_BREAK`] breaks a line inside one, and a final line feed makes an
    /// empty last paragraph.
    #[serde(default)]
    pub blocks: bool,
    /// Px between two paragraphs.
    #[serde(default)]
    pub spacing: f32,
    /// Px the first line of a paragraph starts further in.
    #[serde(default)]
    pub indent: f32,
    /// The free width of a wrapped line goes to its spaces.
    #[serde(default)]
    pub justify: bool,
    /// Where the lines stand in a box higher than they are. It needs `box_height`.
    #[serde(default)]
    pub vertical_align: Option<TextVerticalAlign>,
    #[serde(default)]
    pub box_height: Option<f32>,
    /// The text begins at the cap height of its first line and ends at the baseline of its last one.
    #[serde(default)]
    pub trim: bool,
    /// The list item of each paragraph, counted by line feeds. A paragraph past the end is none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<Option<ListItem>>,
    /// Px between two items. Omitted: `spacing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_spacing: Option<f32>,
    /// Lines the text shows; when more follow, the last one ends with [`ELLIPSIS`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrap: Option<TextWrap>,
}

/// One line before it is shaped.
#[derive(Debug, Clone)]
pub(crate) struct LinePlan {
    pub range: Range<usize>,
    pub is_rtl: bool,
    pub hard_break: bool,
    /// Px left free on the start side.
    pub pad: f32,
    /// Px between this line and the one above it.
    pub space_before: f32,
    /// Whether the line was wrapped, so justification applies to it.
    pub wrapped: bool,
    /// The paragraph whose marker stands beside this line, the first one of an item.
    pub marker: Option<usize>,
    /// The last line shown of a text that has more: it ends with [`ELLIPSIS`].
    pub cut: bool,
}

impl LinePlan {
    fn new(range: Range<usize>, is_rtl: bool) -> Self {
        Self {
            range,
            is_rtl,
            hard_break: false,
            pad: 0.0,
            space_before: 0.0,
            wrapped: false,
            marker: None,
            cut: false,
        }
    }
}

struct WordToken {
    range: Range<usize>,
    is_ws: bool,
    width: f32,
}

/// The room of the lines of one forced-break piece: the first line, then every other one.
#[derive(Clone, Copy)]
struct Room {
    first: f32,
    rest: f32,
}

/// The room a line may use: the room itself, plus a rounding allowance that grows with it
/// and stays under 1/64 px below 1,000 px, so a line exactly as wide as its hug box fits.
fn rounded_room(room: f32) -> f32 {
    if room.is_finite() && room > 0.0 {
        room + room * ROUNDING + 0.001
    } else {
        room
    }
}

pub(crate) fn plan_paragraph_lines(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    max_width: f32,
    opts: ShapeOpts<'_>,
    options: &ParagraphOptions,
) -> Result<Vec<LinePlan>, TextError> {
    let text = bidi.text();
    let mut plans = Vec::new();
    let mut blocks = Blocks::new(text, shaper.font_size, options);

    for para in bidi.paragraphs() {
        let content_end = trim_paragraph_separator(text, para.range.clone());
        let has_hard_break = content_end < para.range.end;
        let mut pieces = Vec::new();
        let mut start = para.range.start;
        if options.blocks {
            for (at, letter) in text[start..content_end].char_indices() {
                if letter == LINE_BREAK {
                    let at = para.range.start + at;
                    pieces.push(start..at);
                    start = at + letter.len_utf8();
                }
            }
        }
        pieces.push(start..content_end);
        let joint = match options.wrap {
            Some(TextWrap::Pretty) => {
                pretty_joint(&text[para.range.start..content_end]).map(|at| para.range.start + at)
            }
            _ => None,
        };

        let block = blocks.next(para.range.start);
        let first_line = plans.len();
        let count = pieces.len();
        let mut planned = Vec::with_capacity(count);
        for (index, piece) in pieces.into_iter().enumerate() {
            let pad = if index == 0 { block.first } else { block.rest };
            let room = Room {
                first: rounded_room(max_width - pad),
                rest: rounded_room(max_width - block.rest),
            };
            let tokens = tokens(bidi, shaper, piece.clone(), joint, opts)?;
            let lines = fit(
                bidi,
                shaper,
                &tokens,
                piece,
                para.is_rtl(),
                room,
                max_width,
                opts,
            )?;
            planned.push((tokens, room, pad, lines));
        }
        let lines: usize = planned.iter().map(|piece| piece.3.len()).sum();
        // A browser leaves a long paragraph, and one the line limit cuts, as it is.
        let balance = options.wrap == Some(TextWrap::Balance)
            && lines <= BALANCED_LINES
            && options
                .line_limit
                .is_none_or(|limit| plans.len() + lines <= limit as usize);
        for (index, (tokens, room, pad, mut piece)) in planned.into_iter().enumerate() {
            if balance && piece.len() > 1 {
                piece = balanced(bidi, shaper, &tokens, piece, room, max_width, opts)?;
            }
            for plan in &mut piece {
                plan.pad = block.rest;
            }
            if let Some(first) = piece.first_mut() {
                first.pad = pad;
            }
            if let Some(last) = piece.last_mut() {
                last.hard_break = has_hard_break || index + 1 < count;
            }
            plans.append(&mut piece);
        }
        plans[first_line].space_before = block.space_before;
        plans[first_line].marker = block.marker;
    }

    // In blocks a final line feed makes an empty paragraph, as in an editor.
    let open = options.blocks && text.ends_with('\n');
    if plans.is_empty() || open {
        let block = blocks.next(text.len());
        let mut plan = LinePlan::new(text.len()..text.len(), false);
        plan.pad = block.first;
        plan.space_before = block.space_before;
        plan.marker = block.marker;
        plans.push(plan);
    }

    Ok(plans)
}

/// What a paragraph is as a block: the room before its lines, the space above it and its marker.
struct Block {
    first: f32,
    rest: f32,
    space_before: f32,
    marker: Option<usize>,
}

/// The paragraphs of a text one after the other.
struct Blocks<'a> {
    text: &'a str,
    font_size: f32,
    options: &'a ParagraphOptions,
    /// Line feeds before `at`, the number of the paragraph that begins there.
    number: usize,
    at: usize,
    /// Whether the paragraph above is a list item.
    above: Option<bool>,
}

impl<'a> Blocks<'a> {
    fn new(text: &'a str, font_size: f32, options: &'a ParagraphOptions) -> Self {
        Self {
            text,
            font_size,
            options,
            number: 0,
            at: 0,
            above: None,
        }
    }

    fn next(&mut self, start: usize) -> Block {
        self.number += self.text[self.at..start].matches('\n').count();
        self.at = start;
        let options = self.options;
        let item = options.items.get(self.number).and_then(Option::as_ref);
        let spacing = match (self.above, item) {
            (None, _) => 0.0,
            (Some(true), Some(_)) => options.list_spacing.unwrap_or(options.spacing),
            _ => options.spacing,
        };
        self.above = Some(item.is_some());
        let (first, rest) = match item {
            Some(item) => {
                let indent = (item.indent * self.font_size).max(0.0);
                (indent, indent)
            }
            None => (options.indent.max(0.0), 0.0),
        };
        // Another paragraph separator than a line feed does not begin a new item.
        let begins = start == 0 || self.text[..start].ends_with('\n');
        Block {
            first,
            rest,
            space_before: spacing.max(0.0),
            marker: (item.is_some() && begins).then_some(self.number),
        }
    }
}

/// The words of the text between two forced breaks and the spaces between them, measured.
fn tokens(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    content_range: Range<usize>,
    joint: Option<usize>,
    opts: ShapeOpts<'_>,
) -> Result<Vec<WordToken>, TextError> {
    let text = bidi.text();
    // Split content_range into alternating whitespace / non-whitespace word tokens.
    let mut tokens: Vec<WordToken> = Vec::new();
    let slice = &text[content_range.clone()];
    let mut cur_start = content_range.start;
    let mut cur_is_ws: Option<bool> = None;
    for (rel_idx, ch) in slice.char_indices() {
        let abs_idx = content_range.start + rel_idx;
        // The space `wrap: pretty` keeps is a letter like the others: no line ends there.
        let is_ws = ch.is_whitespace() && Some(abs_idx) != joint;
        match cur_is_ws {
            Some(prev) if prev == is_ws => {}
            Some(prev) => {
                push_token(&mut tokens, bidi, shaper, cur_start..abs_idx, prev, opts)?;
                cur_start = abs_idx;
                cur_is_ws = Some(is_ws);
            }
            None => {
                cur_start = abs_idx;
                cur_is_ws = Some(is_ws);
            }
        }
    }
    if let Some(prev) = cur_is_ws {
        push_token(
            &mut tokens,
            bidi,
            shaper,
            cur_start..content_range.end,
            prev,
            opts,
        )?;
    }

    Ok(tokens)
}

/// A word or a run of spaces, measured. A word of Japanese or Korean is as many tokens as there are places in
/// it where a line may end; it is shaped once for all of them.
fn push_token(
    tokens: &mut Vec<WordToken>,
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    range: Range<usize>,
    is_ws: bool,
    opts: ShapeOpts<'_>,
) -> Result<(), TextError> {
    let starts = if shaper.cjk && !is_ws {
        part_starts(&bidi.text()[range.clone()], range.start)
    } else {
        vec![range.start]
    };
    if starts.len() == 1 {
        let width = measure_logical_slice(bidi, shaper, range.clone(), opts)?;
        tokens.push(WordToken {
            range,
            is_ws,
            width,
        });
        return Ok(());
    }
    let mut widths = vec![0.0_f32; starts.len()];
    logical_advances(bidi, shaper, range.clone(), opts, |cluster, advance| {
        widths[starts.partition_point(|&start| start <= cluster).max(1) - 1] += advance;
    })?;
    for (index, (&start, width)) in starts.iter().zip(widths).enumerate() {
        let end = starts.get(index + 1).copied().unwrap_or(range.end);
        tokens.push(WordToken {
            range: start..end,
            is_ws,
            width,
        });
    }
    Ok(())
}

/// Where the parts of a word begin, between which a line may end; `at` is where the word begins.
fn part_starts(word: &str, at: usize) -> Vec<usize> {
    let mut starts = vec![at];
    // The letter before this place, without the marks it carries.
    let mut before = None;
    for (offset, ch) in word.char_indices() {
        if is_cluster_extension(ch) {
            continue;
        }
        if before.is_some_and(|before| may_break(before, ch)) {
            starts.push(at + offset);
        }
        before = Some(ch);
    }
    starts
}

/// The lines those words make, wrapped under `max_width`.
#[allow(clippy::too_many_arguments)]
fn fit(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    tokens: &[WordToken],
    content_range: Range<usize>,
    is_rtl: bool,
    room: Room,
    max_width: f32,
    opts: ShapeOpts<'_>,
) -> Result<Vec<LinePlan>, TextError> {
    let wrap_enabled = max_width.is_finite() && max_width > 0.0;
    let mut plans = Vec::new();
    if content_range.is_empty() {
        plans.push(LinePlan::new(content_range, is_rtl));
        return Ok(plans);
    }

    let limit = |plans: &[LinePlan]| {
        if plans.is_empty() {
            room.first
        } else {
            room.rest
        }
    };
    let line = |start: usize, end: usize| {
        let mut plan = LinePlan::new(start..end, is_rtl);
        plan.wrapped = true;
        plan
    };
    let mut cur_line: Option<(usize, usize, f32)> = None;
    let mut has_non_ws = false;
    let mut pending_ws_width = 0.0_f32;
    // How far the added widths of the current line may be from its real width: a word and the space beside it can
    // be kerned ("Rio, BR" in the bolder faces), and each was measured alone.
    let mut drift = 0.0_f32;

    for tok in tokens {
        if tok.is_ws {
            if cur_line.is_none() {
                cur_line = Some((tok.range.start, tok.range.end, tok.width));
            } else {
                pending_ws_width += tok.width;
            }
            continue;
        }

        // The line with this word. Near the limit the added widths do not decide: the line is measured in one piece.
        let mut joined = tok.width;
        if let Some((ls, _, lw)) = cur_line {
            joined = lw + pending_ws_width + tok.width;
            if pending_ws_width != 0.0 {
                drift += pending_ws_width.abs().max(shaper.font_size * 0.25);
            }
            if has_non_ws && wrap_enabled && (joined - limit(&plans)).abs() <= drift {
                joined = measure_logical_slice(bidi, shaper, ls..tok.range.end, opts)?;
                drift = 0.0;
            }
        }
        let fits = cur_line.is_some() && (!has_non_ws || joined <= limit(&plans));
        // A word wider than a whole line is broken between its letters. The first line may be
        // shorter than the others, which the word then does not have to be broken for.
        let own = if cur_line.is_some() && has_non_ws && !fits {
            room.rest
        } else {
            limit(&plans)
        };
        if wrap_enabled && tok.width > own {
            if has_non_ws && let Some((ls, le, _)) = cur_line.take() {
                plans.push(line(ls, le));
                pending_ws_width = 0.0;
                has_non_ws = false;
            }
            let chunks = split_overlong_token(bidi, shaper, tok, (limit(&plans), room.rest), opts)?;
            for (idx, chunk) in chunks.into_iter().enumerate() {
                if idx == 0 {
                    cur_line = match cur_line {
                        Some((ls, _, lw)) if lw + chunk.width <= limit(&plans) => {
                            Some((ls, chunk.range.end, lw + chunk.width))
                        }
                        _ => Some((chunk.range.start, chunk.range.end, chunk.width)),
                    };
                } else {
                    if let Some((ls, le, _)) = cur_line.take() {
                        plans.push(line(ls, le));
                    }
                    cur_line = Some((chunk.range.start, chunk.range.end, chunk.width));
                }
                drift = 0.0;
                pending_ws_width = 0.0;
                has_non_ws = true;
            }
            continue;
        }

        if let Some((ls, le, _)) = cur_line {
            if has_non_ws && wrap_enabled && joined > limit(&plans) {
                plans.push(line(ls, le));
                cur_line = Some((tok.range.start, tok.range.end, tok.width));
                drift = 0.0;
            } else {
                cur_line = Some((ls, tok.range.end, joined));
            }
        } else {
            cur_line = Some((tok.range.start, tok.range.end, tok.width));
        }
        pending_ws_width = 0.0;
        has_non_ws = true;
    }

    // The last line was not wrapped.
    if let Some((ls, le, _)) = cur_line {
        plans.push(LinePlan::new(ls..le, is_rtl));
    }
    Ok(plans)
}

/// The same words under the narrowest width that makes no more lines of them, and breaks no word.
fn balanced(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    tokens: &[WordToken],
    greedy: Vec<LinePlan>,
    room: Room,
    max_width: f32,
    opts: ShapeOpts<'_>,
) -> Result<Vec<LinePlan>, TextError> {
    let widest = tokens
        .iter()
        .filter(|token| !token.is_ws)
        .fold(0.0_f32, |widest, token| widest.max(token.width));
    let (Some(first), Some(last)) = (greedy.first(), greedy.last()) else {
        return Ok(greedy);
    };
    let (range, is_rtl) = (first.range.start..last.range.end, first.is_rtl);
    let narrowed = |by: f32| {
        let room = Room {
            first: room.first - by,
            rest: room.rest - by,
        };
        fit(
            bidi,
            shaper,
            tokens,
            range.clone(),
            is_rtl,
            room,
            max_width,
            opts,
        )
    };
    // How much narrower the lines may be.
    let (mut low, mut high) = (0.0_f32, (room.first.min(room.rest) - widest).max(0.0));
    for _ in 0..16 {
        let by = f32::midpoint(low, high);
        if narrowed(by)?.len() <= greedy.len() {
            low = by;
        } else {
            high = by;
        }
    }
    if low > 0.0 { narrowed(low) } else { Ok(greedy) }
}

fn split_overlong_token(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    token: &WordToken,
    (first, rest): (f32, f32),
    opts: ShapeOpts<'_>,
) -> Result<Vec<WordToken>, TextError> {
    let text = bidi.text();
    let mut chunks = Vec::new();
    let mut max_width = first;
    let mut chunk_start = token.range.start;
    let mut scan = token.range.start;
    let mut fit_end = chunk_start;
    let mut fit_width = 0.0;

    while scan < token.range.end {
        let next = shaper.cluster_end(text, scan, token.range.end);
        let width = measure_logical_slice(bidi, shaper, chunk_start..next, opts)?;
        if width <= max_width {
            fit_end = next;
            fit_width = width;
            scan = next;
        } else if fit_end > chunk_start {
            chunks.push(WordToken {
                range: chunk_start..fit_end,
                is_ws: false,
                width: fit_width,
            });
            max_width = rest;
            chunk_start = fit_end;
            scan = fit_end;
            fit_end = chunk_start;
            fit_width = 0.0;
        } else {
            chunks.push(WordToken {
                range: chunk_start..next,
                is_ws: false,
                width,
            });
            max_width = rest;
            chunk_start = next;
            scan = next;
            fit_end = chunk_start;
            fit_width = 0.0;
        }
    }

    if fit_end > chunk_start {
        let width = measure_logical_slice(bidi, shaper, chunk_start..fit_end, opts)?;
        chunks.push(WordToken {
            range: chunk_start..fit_end,
            is_ws: false,
            width,
        });
    }

    Ok(chunks)
}

/// A line with its place under the top of the first one.
#[derive(Debug, Clone)]
pub(crate) struct PlacedLine {
    pub plan: LinePlan,
    pub top: f32,
    /// From the top of the line down to its baseline, and from there to its bottom.
    pub above: f32,
    pub below: f32,
}

#[derive(Debug, Clone)]
pub(crate) struct Layout {
    pub lines: Vec<PlacedLine>,
    /// The lines past the line limit. A box that hugs its text is as wide as the widest of all, as in CSS.
    pub hidden: Vec<LinePlan>,
    /// Height of all lines and the space between them, less what is trimmed.
    pub height: f32,
    /// Px taken off above the first line.
    pub trim_top: f32,
}

/// The lines of `bidi` under `max_width`, one below the other.
pub(crate) fn lay_out(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    max_width: f32,
    opts: ShapeOpts<'_>,
    options: &ParagraphOptions,
) -> Result<Layout, TextError> {
    let mut plans = plan_paragraph_lines(bidi, shaper, max_width, opts, options)?;
    let mut hidden = Vec::new();
    if let Some(limit) = options.line_limit.map(|limit| limit as usize)
        && limit > 0
        && plans.len() > limit
    {
        hidden = plans.split_off(limit);
        if let Some(last) = plans.last_mut() {
            last.cut = true;
        }
    }
    let mut lines = Vec::with_capacity(plans.len());
    let mut top = 0.0_f32;
    for plan in plans {
        let (above, below) = shaper.line_box(&plan.range);
        top += plan.space_before;
        lines.push(PlacedLine {
            plan,
            top,
            above,
            below,
        });
        top += above + below;
    }
    let (trim_top, trim_bottom) = if options.trim {
        shaper.trim()
    } else {
        (0.0, 0.0)
    };
    Ok(Layout {
        lines,
        hidden,
        height: (top - trim_top - trim_bottom).max(0.0),
        trim_top,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        PINNED_FONT_ID, ShapedInkReport, TextStyleOptions, measure_pinned_paragraph_with_style,
        shape_pinned_ink_with_style,
    };
    use lh_core::TextAlign;

    const SIZE: f32 = 20.0;
    const WIDTH: f32 = 160.0;
    const LINE: f32 = 30.0;
    /// Cap height of Inter at `SIZE`, and the baseline under the top of a line of 30 px.
    const CAP: f32 = SIZE * 1490.0 / 2048.0;
    const BASELINE: f32 = (LINE - SIZE * 2478.0 / 2048.0) / 2.0 + SIZE * 1984.0 / 2048.0;
    const PROSE: &str = "one two three four five six seven eight nine ten";

    fn style(paragraph: ParagraphOptions) -> TextStyleOptions {
        TextStyleOptions::default()
            .with_line_height(Some(LINE))
            .with_paragraph(paragraph)
    }

    fn blocks(spacing: f32, indent: f32) -> ParagraphOptions {
        ParagraphOptions {
            blocks: true,
            spacing,
            indent,
            ..ParagraphOptions::default()
        }
    }

    fn measure(text: &str, style: &TextStyleOptions) -> crate::ParagraphMetrics {
        measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, WIDTH, style)
            .expect("measure")
    }

    fn ink(text: &str, style: &TextStyleOptions) -> ShapedInkReport {
        shape_pinned_ink_with_style(PINNED_FONT_ID, text, SIZE, WIDTH, 0.0, 0.0, style)
            .expect("shape")
    }

    /// Left, top, right and bottom of the ink between two heights.
    fn bounds(report: &ShapedInkReport, from: f32, to: f32) -> (f32, f32, f32, f32) {
        report
            .contours
            .iter()
            .flatten()
            .filter(|point| point.1 >= from && point.1 < to)
            .fold(
                (f32::MAX, f32::MAX, f32::MIN, f32::MIN),
                |(left, top, right, bottom), &(x, y)| {
                    (left.min(x), top.min(y), right.max(x), bottom.max(y))
                },
            )
    }

    fn starts(metrics: &crate::ParagraphMetrics) -> Vec<usize> {
        metrics.lines.iter().map(|line| line.start).collect()
    }

    #[test]
    fn a_text_without_the_fields_is_drawn_as_before() {
        for text in ["", "a\n", "one\u{2028}two", PROSE, "a\n\nb"] {
            let plain = style(ParagraphOptions::default());
            let bare = TextStyleOptions::default().with_line_height(Some(LINE));
            assert_eq!(measure(text, &plain), measure(text, &bare), "{text:?}");
            assert_eq!(ink(text, &plain).contours, ink(text, &bare).contours);
        }
        // A final line feed adds no line, and U+2028 is a space.
        assert_eq!(
            measure("a\n", &style(ParagraphOptions::default()))
                .lines
                .len(),
            1
        );
        assert_eq!(
            measure("one\u{2028}two", &style(ParagraphOptions::default()))
                .lines
                .len(),
            1
        );
    }

    #[test]
    fn paragraph_spacing_stands_between_paragraphs_only() {
        let text = "one\ntwo\nthree";
        let plain = measure(text, &style(blocks(0.0, 0.0)));
        let spaced = measure(text, &style(blocks(12.0, 0.0)));
        assert!((plain.height - 3.0 * LINE).abs() < 0.01);
        assert!((spaced.height - (3.0 * LINE + 24.0)).abs() < 0.01);
        assert!((spaced.lines[0].baseline_y - plain.lines[0].baseline_y).abs() < 0.01);
        assert!((spaced.lines[2].baseline_y - plain.lines[2].baseline_y - 24.0).abs() < 0.01);
        // A wrapped paragraph gets no space inside it.
        let long = measure(PROSE, &style(blocks(12.0, 0.0)));
        assert!((long.height - long.lines.len() as f32 * LINE).abs() < 0.01);
    }

    #[test]
    fn a_final_line_feed_and_an_empty_text_keep_their_paragraph() {
        for (text, lines) in [
            ("", 1),
            ("\n", 2),
            ("a\n", 2),
            ("a\n\n", 3),
            ("\u{2028}", 2),
        ] {
            let metrics = measure(text, &style(blocks(10.0, 0.0)));
            assert_eq!(metrics.lines.len(), lines, "{text:?}");
        }
        // The forced break does not start a paragraph: no space there.
        let forced = measure("a\u{2028}b", &style(blocks(10.0, 0.0)));
        assert!(
            (forced.height - 2.0 * LINE).abs() < 0.01,
            "{}",
            forced.height
        );
    }

    #[test]
    fn the_first_line_of_each_paragraph_is_indented() {
        let text = "one two\nthree";
        let report = ink(text, &style(blocks(0.0, 24.0)));
        let plain = ink(text, &style(blocks(0.0, 0.0)));
        for line in [0.0, LINE] {
            let moved = bounds(&report, line, line + LINE).0 - bounds(&plain, line, line + LINE).0;
            assert!((moved - 24.0).abs() < 0.01, "{moved}");
        }
        let hug = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            "one",
            SIZE,
            f32::INFINITY,
            &style(blocks(0.0, 24.0)),
        )
        .expect("hug");
        let bare = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            "one",
            SIZE,
            f32::INFINITY,
            &style(blocks(0.0, 0.0)),
        )
        .expect("bare");
        assert!((hug.width - bare.width - 24.0).abs() < 0.01);
        // The indent takes room: the first line wraps earlier, the others do not.
        let indented = measure(PROSE, &style(blocks(0.0, 80.0)));
        let free = measure(PROSE, &style(blocks(0.0, 0.0)));
        assert!(indented.lines[0].end < free.lines[0].end);
        // A right-to-left paragraph is indented from the right.
        let hebrew = "\u{5e9}\u{5dc}\u{5d5}\u{5dd}";
        let right = bounds(&ink(hebrew, &style(blocks(0.0, 0.0))), 0.0, LINE).2;
        let inside = bounds(&ink(hebrew, &style(blocks(0.0, 24.0))), 0.0, LINE).2;
        assert!((right - inside - 24.0).abs() < 0.01, "{right} {inside}");
    }

    #[test]
    fn a_word_wider_than_the_indented_line_is_broken() {
        let word = "Supercalifragilisticexpialidocious";
        let metrics = measure(word, &style(blocks(0.0, 60.0)));
        assert!(metrics.lines[0].width <= WIDTH - 60.0 + 0.01);
        assert!(metrics.lines.len() > 1);
        assert!(metrics.lines[1].width > metrics.lines[0].width);
    }

    fn justified() -> ParagraphOptions {
        ParagraphOptions {
            justify: true,
            ..ParagraphOptions::default()
        }
    }

    #[test]
    fn justified_lines_fill_the_box_and_break_at_the_same_places() {
        let text = format!("{PROSE}\nshort line");
        let plain = measure(&text, &style(ParagraphOptions::default()));
        let wide = measure(&text, &style(justified()));
        assert_eq!(starts(&plain), starts(&wide));
        let report = ink(&text, &style(justified()));
        let drawn = ink(&text, &style(ParagraphOptions::default()));
        let count = plain.lines.len();
        for (index, line) in plain.lines.iter().enumerate() {
            let top = index as f32 * LINE;
            let right = bounds(&report, top, top + LINE).2;
            // The last line of each of the two paragraphs stays as it was.
            let last = index + 1 == count || text.as_bytes().get(line.end) == Some(&b'\n');
            if last {
                assert!((right - bounds(&drawn, top, top + LINE).2).abs() < 0.01);
            } else {
                assert!(WIDTH - right < 2.0, "line {index} ends at {right}");
            }
        }
    }

    #[test]
    fn a_line_before_a_forced_break_and_one_without_a_space_stay_as_they_are() {
        let forced = ParagraphOptions {
            justify: true,
            blocks: true,
            ..ParagraphOptions::default()
        };
        let report = ink("a b\u{2028}c d", &style(forced));
        let plain = ink("a b\u{2028}c d", &style(blocks(0.0, 0.0)));
        assert_eq!(report.contours, plain.contours);
        let word = "Supercalifragilisticexpialidocious";
        assert_eq!(
            ink(word, &style(justified())).contours,
            ink(word, &style(ParagraphOptions::default())).contours
        );
    }

    #[test]
    fn justification_leaves_joined_letters_joined() {
        // Three Arabic words, wrapped: only the spaces grow, so every outline keeps its shape.
        let text = "\u{628}\u{628}\u{628} \u{628}\u{628}\u{628} \u{628}\u{628}\u{628}";
        let width = measure_pinned_paragraph_with_style(
            crate::PINNED_ARABIC_FONT_ID,
            "\u{628}\u{628}\u{628} \u{628}\u{628}\u{628}",
            SIZE,
            f32::INFINITY,
            &TextStyleOptions::default(),
        )
        .expect("two words")
        .width
            + 20.0;
        let shape = |options: ParagraphOptions| {
            shape_pinned_ink_with_style(
                crate::PINNED_ARABIC_FONT_ID,
                text,
                SIZE,
                width,
                0.0,
                0.0,
                &TextStyleOptions::default().with_paragraph(options),
            )
            .expect("arabic")
        };
        let (plain, wide) = (shape(ParagraphOptions::default()), shape(justified()));
        assert_eq!(plain.contours.len(), wide.contours.len());
        // Each outline moves as one piece.
        for (before, after) in plain.contours.iter().zip(&wide.contours) {
            assert_eq!(before.len(), after.len());
            let moved = after[0].0 - before[0].0;
            for (a, b) in before.iter().zip(after) {
                assert!((b.0 - a.0 - moved).abs() < 0.01 && (b.1 - a.1).abs() < 0.01);
            }
        }
        assert_ne!(plain.contours, wide.contours);
    }

    #[test]
    fn the_last_line_is_placed_by_the_alignment() {
        let wide = style(justified()).with_align(Some(TextAlign::Right));
        let metrics = measure(PROSE, &wide);
        let report = ink(PROSE, &wide);
        let top = (metrics.lines.len() - 1) as f32 * LINE;
        let last = bounds(&report, top, top + LINE);
        assert!(WIDTH - last.2 < 2.0, "{last:?}");
        assert!(last.0 > 2.0, "{last:?}");
    }

    fn aligned(align: TextVerticalAlign, height: f32) -> TextStyleOptions {
        style(ParagraphOptions {
            vertical_align: Some(align),
            box_height: Some(height),
            ..ParagraphOptions::default()
        })
    }

    #[test]
    fn the_lines_stand_in_the_middle_or_at_the_bottom_of_their_box() {
        let text = "one\ntwo";
        let top = bounds(
            &ink(text, &style(ParagraphOptions::default())),
            -100.0,
            500.0,
        )
        .1;
        for (align, offset) in [
            (TextVerticalAlign::Middle, 20.0),
            (TextVerticalAlign::Bottom, 40.0),
        ] {
            let moved = bounds(
                &ink(text, &aligned(align, 2.0 * LINE + 40.0)),
                -100.0,
                500.0,
            )
            .1;
            assert!((moved - top - offset).abs() < 0.01, "{align:?} {moved}");
            // A box lower than its text keeps its beginning in sight.
            let low = bounds(&ink(text, &aligned(align, LINE)), -100.0, 500.0).1;
            assert!((low - top).abs() < 0.01);
        }
    }

    fn trimmed() -> ParagraphOptions {
        ParagraphOptions {
            trim: true,
            ..ParagraphOptions::default()
        }
    }

    #[test]
    fn trim_cuts_the_box_at_the_cap_height_and_the_last_baseline() {
        let text = "HI\nHI";
        let metrics = measure(text, &style(trimmed()));
        let expected = LINE + CAP;
        assert!(
            (metrics.height - expected).abs() < 0.01,
            "{} {expected}",
            metrics.height
        );
        assert!((metrics.lines[0].baseline_y - CAP).abs() < 0.01);
        let report = ink(text, &style(trimmed()));
        let (_, top, _, bottom) = bounds(&report, -100.0, 500.0);
        // Flat letters: from the top of the box to the bottom of it.
        assert!(top.abs() < 0.1, "{top}");
        assert!((bottom - expected).abs() < 0.1, "{bottom}");
        // What reaches out of the box is as much as was cut off, at most.
        assert!((report.bleed - (BASELINE - CAP).max(LINE - BASELINE)).abs() < 0.01);
        assert_eq!(ink(text, &style(ParagraphOptions::default())).bleed, 0.0);
    }

    #[test]
    fn a_trimmed_text_is_aligned_by_what_is_left_of_it() {
        let options = ParagraphOptions {
            trim: true,
            vertical_align: Some(TextVerticalAlign::Bottom),
            box_height: Some(100.0),
            ..ParagraphOptions::default()
        };
        let bottom = bounds(&ink("HI", &style(options)), -100.0, 500.0).3;
        assert!((bottom - 100.0).abs() < 0.1, "{bottom}");
    }

    fn list(items: &[Option<(&str, f32)>]) -> ParagraphOptions {
        ParagraphOptions {
            blocks: true,
            items: items
                .iter()
                .map(|item| {
                    item.map(|(marker, indent)| ListItem {
                        marker: marker.to_string(),
                        indent,
                    })
                })
                .collect(),
            ..ParagraphOptions::default()
        }
    }

    const BULLET: Option<(&str, f32)> = Some(("\u{2022}", 1.5));

    /// Left and right of the ink of a line, the marker apart from the text of the item.
    fn marker_and_text(report: &ShapedInkReport, line: f32, start: f32) -> [(f32, f32); 2] {
        let mut sides = [(f32::MAX, f32::MIN); 2];
        for contour in &report.contours {
            if !contour.iter().any(|p| p.1 >= line && p.1 < line + LINE) {
                continue;
            }
            let is_text = usize::from(contour.iter().all(|p| p.0 >= start - 0.01));
            for point in contour {
                sides[is_text].0 = sides[is_text].0.min(point.0);
                sides[is_text].1 = sides[is_text].1.max(point.0);
            }
        }
        sides
    }

    #[test]
    fn an_item_starts_further_in_on_every_line_and_its_marker_stands_before_it() {
        let options = list(&[BULLET, BULLET]);
        let text = format!("{PROSE}\nshort");
        let metrics = measure(&text, &style(options.clone()));
        let plain = measure(&text, &style(blocks(0.0, 0.0)));
        assert!(metrics.lines.len() >= plain.lines.len());
        let report = ink(&text, &style(options));
        let indent = 1.5 * SIZE;
        for index in 0..metrics.lines.len() {
            let top = index as f32 * LINE;
            let [marker, words] = marker_and_text(&report, top, indent);
            assert!(
                words.0 >= indent && words.1 <= WIDTH,
                "line {index} {words:?}"
            );
            let first = index == 0 || index + 1 == metrics.lines.len();
            assert_eq!(marker.0 < marker.1, first, "line {index} {marker:?}");
            if first {
                assert!(
                    marker.1 <= indent - AFTER_MARKER_EM * SIZE + 0.01,
                    "{marker:?}"
                );
                assert!(marker.0 >= 0.0, "{marker:?}");
            }
        }
        assert_eq!(report.bleed_x, 0.0);
    }

    #[test]
    fn a_hugging_item_is_as_wide_as_its_indent_and_its_words() {
        let hug = |text: &str, options: ParagraphOptions| {
            measure_pinned_paragraph_with_style(
                PINNED_FONT_ID,
                text,
                SIZE,
                f32::INFINITY,
                &style(options),
            )
            .expect("hug")
        };
        let bare = hug("one", blocks(0.0, 0.0));
        let item = hug("one", list(&[BULLET]));
        assert!((item.width - bare.width - 1.5 * SIZE).abs() < 0.01);
        // An empty item keeps its line, and an empty text that is an item keeps its marker.
        let empty = hug("", list(&[BULLET]));
        assert_eq!(empty.lines.len(), 1);
        assert!((empty.width - 1.5 * SIZE).abs() < 0.01);
        assert!(!ink("", &style(list(&[BULLET]))).contours.is_empty());
        assert!(ink("", &style(list(&[None]))).contours.is_empty());
        for text in ["one\n\ntwo", "one\n"] {
            let lines = text.matches('\n').count() + 1;
            let items = vec![BULLET; lines];
            let report = ink(text, &style(list(&items)));
            for line in 0..lines {
                let [marker, _] = marker_and_text(&report, line as f32 * LINE, 1.5 * SIZE);
                assert!(marker.0 < marker.1, "{text:?} line {line}");
            }
        }
    }

    #[test]
    fn items_have_their_own_space_and_the_indent_of_a_paragraph_is_not_theirs() {
        let mut options = list(&[BULLET, BULLET, None]);
        options.spacing = 20.0;
        options.list_spacing = Some(4.0);
        options.indent = 50.0;
        let metrics = measure("a\nb\nc", &style(options.clone()));
        let tops: Vec<f32> = metrics
            .lines
            .iter()
            .map(|line| line.baseline_y - BASELINE)
            .collect();
        for (got, expected) in tops.iter().zip([0.0, LINE + 4.0, 2.0 * LINE + 24.0]) {
            assert!((got - expected).abs() < 0.01, "{tops:?}");
        }
        options.list_spacing = None;
        let without = measure("a\nb\nc", &style(options.clone()));
        assert!((without.height - (3.0 * LINE + 40.0)).abs() < 0.01);
        // The paragraph after the list is indented as a paragraph, the items by their list.
        let report = ink("a\nb\nc", &style(options));
        let [marker, words] = marker_and_text(&report, 0.0, 1.5 * SIZE);
        assert!(
            marker.0 < marker.1 && words.0 < 1.5 * SIZE + 4.0,
            "{words:?}"
        );
        let last = bounds(&report, 2.0 * LINE + 40.0, 3.0 * LINE + 40.0);
        assert!((50.0..54.0).contains(&last.0), "{last:?}");
    }

    #[test]
    fn a_hanging_marker_stands_outside_the_box() {
        let options = list(&[Some(("\u{2022}", 0.0)), Some(("\u{25e6}", 1.5))]);
        let report = ink("one\ntwo", &style(options));
        let [outer, words] = marker_and_text(&report, 0.0, 0.0);
        assert!(
            outer.1 <= -AFTER_MARKER_EM * SIZE + 0.01 && words.0 >= 0.0,
            "{outer:?}"
        );
        assert!(
            (report.bleed_x + outer.0).abs() < SIZE * 0.2,
            "{}",
            report.bleed_x
        );
        assert!(report.bleed_x >= -outer.0);
        let [deeper, _] = marker_and_text(&report, LINE, 1.5 * SIZE);
        assert!(deeper.0 > 0.0, "{deeper:?}");
    }

    #[test]
    fn a_right_to_left_item_is_mirrored_and_a_marker_is_never_styled_by_a_range() {
        let hebrew = "\u{5e9}\u{5dc}\u{5d5}\u{5dd}";
        let report = ink(hebrew, &style(list(&[Some(("1.", 1.5))])));
        let indent = 1.5 * SIZE;
        let marker: Vec<f32> = report
            .contours
            .iter()
            .flatten()
            .map(|point| point.0)
            .filter(|x| *x > WIDTH - indent)
            .collect();
        let right = bounds(&report, 0.0, LINE).2;
        assert!(!marker.is_empty() && right <= WIDTH + 0.01, "{right}");
        assert!(
            marker
                .iter()
                .all(|x| *x >= WIDTH - indent + AFTER_MARKER_EM * SIZE - 0.01)
        );
        let words = bounds(&ink(hebrew, &style(blocks(0.0, 0.0))), 0.0, LINE);
        let inside = report
            .contours
            .iter()
            .flatten()
            .map(|point| point.0)
            .filter(|x| *x <= WIDTH - indent)
            .fold(f32::MIN, f32::max);
        assert!((words.2 - inside - indent).abs() < 0.01);

        // A larger range at the start of an item leaves the marker as it was.
        let options = list(&[BULLET]);
        let plain = ink("one", &style(options.clone()));
        let spans = vec![crate::TextSpan {
            start: 0,
            end: 1,
            font_size: Some(40.0),
            ..crate::TextSpan::default()
        }];
        let large = ink("one", &style(options).with_spans(spans));
        let left = |report: &ShapedInkReport| {
            report
                .contours
                .iter()
                .filter(|contour| contour.iter().all(|point| point.0 < indent))
                .map(|contour| {
                    contour
                        .iter()
                        .fold(f32::MAX, |least, point| least.min(point.0))
                })
                .fold(f32::MAX, f32::min)
        };
        assert!((left(&plain) - left(&large)).abs() < 0.01);
    }

    fn limited(lines: u32) -> ParagraphOptions {
        ParagraphOptions {
            line_limit: Some(lines),
            ..ParagraphOptions::default()
        }
    }

    fn wrapped(wrap: TextWrap) -> ParagraphOptions {
        ParagraphOptions {
            blocks: true,
            wrap: Some(wrap),
            ..ParagraphOptions::default()
        }
    }

    /// Ink of `text` in a box `width` wide.
    fn ink_in(text: &str, width: f32, options: ParagraphOptions) -> ShapedInkReport {
        shape_pinned_ink_with_style(PINNED_FONT_ID, text, SIZE, width, 0.0, 0.0, &style(options))
            .expect("shape")
    }

    /// Width of `text` on one line.
    fn width_of(text: &str) -> f32 {
        measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            text,
            SIZE,
            f32::INFINITY,
            &style(ParagraphOptions::default()),
        )
        .expect("measure")
        .width
    }

    /// Contours of an ellipsis, one for each of its dots.
    const DOTS: usize = 3;

    fn contours(text: &str) -> usize {
        ink_in(text, f32::INFINITY, ParagraphOptions::default())
            .contours
            .len()
    }

    #[test]
    fn a_line_limit_ends_the_last_line_shown_with_a_sign() {
        let width = width_of("one two\u{2026}") + 0.5;
        let cut = ink_in("one two threeeeee four", width, limited(1));
        let same = ink_in("one two\u{2026}", width, ParagraphOptions::default());
        assert_eq!(cut.contours.len(), same.contours.len());
        assert!((bounds(&cut, 0.0, LINE).2 - bounds(&same, 0.0, LINE).2).abs() < 0.1);
        assert!(cut.contours.iter().flatten().all(|point| point.1 < LINE));

        let metrics = measure(PROSE, &style(limited(2)));
        assert_eq!(metrics.lines.len(), 2);
        assert!((metrics.height - 2.0 * LINE).abs() < 0.01);
        assert_eq!(
            starts(&metrics),
            starts(&measure(PROSE, &style(ParagraphOptions::default())))[..2]
        );
    }

    #[test]
    fn letters_leave_the_end_of_the_line_until_the_sign_fits() {
        let width = width_of("one two") + 1.0;
        let cut = ink_in("one two threeeeee", width, limited(1));
        let (_, _, right, bottom) = bounds(&cut, 0.0, LINE);
        assert!(right <= width + 0.5, "{right} {width}");
        assert!(bottom < LINE);
        assert!(cut.contours.len() < contours("one two") + DOTS);
        assert!(cut.contours.len() > contours("one") + DOTS - 1);
        // A box narrower than the sign shows the sign alone.
        assert_eq!(ink_in("abc def", 4.0, limited(1)).contours.len(), DOTS);
    }

    #[test]
    fn a_sign_stands_only_where_more_follows() {
        for text in ["one two", "a\nb"] {
            let plain = ink(text, &style(ParagraphOptions::default()));
            assert_eq!(
                ink(text, &style(limited(2))).contours,
                plain.contours,
                "{text:?}"
            );
        }
        // A final line feed is a line only where paragraphs are blocks.
        assert_eq!(ink("a\n", &style(limited(1))).contours.len(), contours("a"));
        let blocked = ParagraphOptions {
            blocks: true,
            ..limited(1)
        };
        assert_eq!(
            ink("a\n", &style(blocked)).contours.len(),
            contours("a") + DOTS
        );
        // An empty last line shows the sign alone.
        let empty = ink("a\n\nb", &style(limited(2)));
        assert_eq!(empty.contours.len(), contours("a") + DOTS);
        assert!(bounds(&empty, LINE, 3.0 * LINE).3 < 2.0 * LINE);
        assert!(ink("", &style(limited(1))).contours.is_empty());
        assert!((measure("", &style(limited(1))).height - LINE).abs() < 0.01);
    }

    #[test]
    fn a_box_that_hugs_is_as_wide_as_its_widest_line_hidden_ones_too() {
        let metrics = measure_pinned_paragraph_with_style(
            PINNED_FONT_ID,
            "a\nmuch longer than that",
            SIZE,
            f32::INFINITY,
            &style(limited(1)),
        )
        .expect("measure");
        assert_eq!(metrics.lines.len(), 1);
        assert!((metrics.width - width_of("much longer than that")).abs() < 0.01);
    }

    /// "A, B" is narrower than "A," and " " and "B" in the bolder faces, whose comma and space are kerned.
    #[test]
    fn a_line_ends_where_its_kerned_words_no_longer_fit() {
        const TEXT: &str =
            "Fortaleza, BR and Portland, OR, To Wa, AV. Yes, Tom, 12.99, T. V, a, b, c, and so on";
        let faces = [
            PINNED_FONT_ID,
            lh_core::INTER_MEDIUM_FONT_ID,
            lh_core::INTER_SEMIBOLD_FONT_ID,
            lh_core::INTER_BOLD_FONT_ID,
        ];
        for face in faces {
            for spacing in [0.0, -0.4, 1.5] {
                let style = style(ParagraphOptions::default()).with_letter_spacing(Some(spacing));
                let measure = |text: &str, width: f32| {
                    measure_pinned_paragraph_with_style(face, text, SIZE, width, &style)
                        .expect("measure")
                };
                // A box that hugs its words keeps them on one line.
                for text in ["Fortaleza, BR", "Portland, OR", "Read more", TEXT] {
                    let width = measure(text, f32::INFINITY).width;
                    assert_eq!(measure(text, width).lines.len(), 1, "{face} {text:?}");
                }
                for step in 0..60_u8 {
                    let width = 130.0 + 3.7 * f32::from(step);
                    let lines = measure(TEXT, width).lines;
                    for pair in lines.windows(2) {
                        assert!(pair[0].width <= width + 0.01, "{face} {width}");
                        let next = TEXT[pair[1].start..].split(' ').next().unwrap();
                        let longer = &TEXT[pair[0].start..pair[1].start + next.len()];
                        let longer = measure(longer, f32::INFINITY).width;
                        assert!(longer > width, "{face} {width}: {longer}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_link_past_the_limit_is_not_reported() {
        let text = "one\ntwo";
        let linked = |limit: u32| {
            let mut style = style(limited(limit));
            style.spans = vec![crate::TextSpan {
                start: 4,
                end: 7,
                link: 1,
                ..crate::TextSpan::default()
            }];
            ink(text, &style).links.len()
        };
        assert_eq!((linked(1), linked(2)), (0, 1));
    }

    #[test]
    fn a_right_to_left_line_has_its_sign_on_the_left() {
        let text = "\u{5e9}\u{5dc}\u{5d5}\u{5dd} \u{5e2}\u{5d5}\u{5dc}\u{5dd}\n\u{5e9}\u{5dc}\u{5d5}\u{5dd}";
        let report = ink(text, &style(limited(1)));
        let sides = |contours: &[Vec<(f32, f32)>]| {
            contours
                .iter()
                .flatten()
                .fold((f32::MAX, f32::MIN), |(left, right), point| {
                    (left.min(point.0), right.max(point.0))
                })
        };
        // The sign is drawn first.
        let (sign, letters) = report.contours.split_at(DOTS);
        assert!(sides(sign).1 < sides(letters).0);
        assert!(sides(letters).1 > WIDTH - 5.0);
    }

    #[test]
    fn a_marker_past_the_limit_is_not_drawn() {
        let options = ParagraphOptions {
            line_limit: Some(1),
            ..list(&[BULLET, BULLET])
        };
        let report = ink("a\nb", &style(options));
        assert_eq!(
            report.contours.len(),
            contours("\u{2022}") + contours("a") + DOTS
        );
    }

    #[test]
    fn balance_shortens_the_long_lines_of_a_short_paragraph() {
        let text = "one two three four five";
        let width = width_of("one two three four") + 1.0;
        let at = |options: ParagraphOptions| {
            measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, SIZE, width, &style(options))
                .expect("measure")
        };
        let (greedy, balanced) = (at(blocks(0.0, 0.0)), at(wrapped(TextWrap::Balance)));
        assert_eq!((greedy.lines.len(), balanced.lines.len()), (2, 2));
        assert_eq!(starts(&greedy), [0, 19]);
        assert_eq!(starts(&balanced), [0, 14]);
        assert!(balanced.width < greedy.width);
        // A paragraph the limit cuts stays as it is.
        let cut = ParagraphOptions {
            line_limit: Some(1),
            ..wrapped(TextWrap::Balance)
        };
        assert_eq!(at(cut).lines[0].end, greedy.lines[0].end);
    }

    #[test]
    fn a_long_paragraph_is_not_balanced() {
        let text = "one two three four five ".repeat(8);
        let width = width_of("one two three four") + 1.0;
        let at = |options: ParagraphOptions| {
            measure_pinned_paragraph_with_style(PINNED_FONT_ID, &text, SIZE, width, &style(options))
                .expect("measure")
        };
        assert!(at(blocks(0.0, 0.0)).lines.len() > 6);
        assert_eq!(
            starts(&at(wrapped(TextWrap::Balance))),
            starts(&at(blocks(0.0, 0.0)))
        );
    }

    #[test]
    fn pretty_takes_a_second_word_down_to_a_lone_last_one() {
        let text = "one two three four five six";
        let width = width_of("one two three four five") + 1.0;
        let at = |options: ParagraphOptions| {
            starts(
                &measure_pinned_paragraph_with_style(
                    PINNED_FONT_ID,
                    text,
                    SIZE,
                    width,
                    &style(options),
                )
                .expect("measure"),
            )
        };
        assert_eq!(at(blocks(0.0, 0.0)), [0, 24]);
        assert_eq!(at(wrapped(TextWrap::Pretty)), [0, 19]);
    }
}
