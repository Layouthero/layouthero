//! The letters of a line, gathered into the words a vector file writes as text.

use crate::curves::{self, ContourKey, Words};
use crate::emoji::{cluster_end, shows_as_emoji};

/// One glyph of a line as it was drawn, from left to right.
pub(crate) struct Drawn<'a> {
    /// Byte of the text where its character begins.
    pub cluster: usize,
    pub face: &'a str,
    pub size: f32,
    /// Number of the paint of the letters.
    pub paint: u16,
    pub rtl: bool,
    pub x: f32,
    pub baseline: f32,
    pub advance: f32,
    /// Letter spacing in `advance`.
    pub spacing: f32,
    /// Nothing when the face has no outline for it.
    pub contours: Vec<ContourKey>,
}

/// Record the words of a line of `text` that ends at byte `end`. With `apart`, a space ends a word, as where
/// a justified line has widened its spaces.
pub(crate) fn record_line(text: &str, end: usize, apart: bool, line: Vec<Drawn<'_>>) {
    // Where the characters of the line begin, to know where the last one of a word ends.
    let mut bounds: Vec<usize> = line.iter().map(|glyph| glyph.cluster).collect();
    bounds.push(end);
    bounds.sort_unstable();
    bounds.dedup();
    let space = |glyph: &Drawn<'_>| {
        text.get(glyph.cluster..)
            .and_then(|rest| rest.chars().next())
            .is_none_or(char::is_whitespace)
    };
    // An emoji stays a shape in its own colors: as text it would take the reader's emoji font.
    let emoji = |glyph: &Drawn<'_>| {
        let end = cluster_end(text, glyph.cluster, text.len());
        text.get(glyph.cluster..end).is_some_and(shows_as_emoji)
    };
    let together = |a: &Drawn<'_>, b: &Drawn<'_>| {
        a.face == b.face
            && a.size.to_bits() == b.size.to_bits()
            && a.paint == b.paint
            && a.rtl == b.rtl
            && a.baseline.to_bits() == b.baseline.to_bits()
    };
    let mut start = 0;
    while start < line.len() {
        let first = &line[start];
        if emoji(first) {
            start += 1;
            continue;
        }
        let mut stop = start + 1;
        while stop < line.len()
            && together(first, &line[stop])
            && !emoji(&line[stop])
            && !(apart && (space(&line[stop]) || space(first)))
        {
            stop += 1;
        }
        let mut group = &line[start..stop];
        start = stop;
        while group.first().is_some_and(space) {
            group = &group[1..];
        }
        while group.last().is_some_and(space) {
            group = &group[..group.len() - 1];
        }
        let (Some(left), Some(right)) = (group.first(), group.last()) else {
            continue;
        };
        let low = group.iter().map(|glyph| glyph.cluster).min().unwrap_or(0);
        let high = group.iter().map(|glyph| glyph.cluster).max().unwrap_or(0);
        let after = bounds.partition_point(|bound| *bound <= high);
        let until = bounds.get(after).copied().unwrap_or(end);
        let Some(characters) = text.get(low..until) else {
            continue;
        };
        // From right to left the spacing of the last letter stands on its left, inside the word.
        let trailing = if right.rtl { 0.0 } else { right.spacing };
        curves::record_words(
            Words {
                text: characters.trim_end().to_string(),
                x: left.x,
                baseline: left.baseline,
                width: group.iter().map(|glyph| glyph.advance).sum::<f32>() - trailing,
                size: left.size,
                face: left.face.to_string(),
                rtl: left.rtl,
            },
            group
                .iter()
                .flat_map(|glyph| glyph.contours.iter().cloned())
                .collect(),
        );
    }
}
