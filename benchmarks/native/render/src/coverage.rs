//! How much of every pixel a shape covers (edge smoothing).
//!
//! Closed contours (glyphs, filled paths) add the exact area beside each of their edges to the
//! pixels the edge crosses. A stroke is a union of convex pieces that overlap, so it is taken on
//! [`LINES`] lines through every pixel row, exactly along the line. Sums are whole numbers: the
//! coverage of a pixel does not depend on which other pixels are asked for, so a partial redraw
//! paints exactly what a full one paints.

use crate::Transform;

/// A whole pixel in the sums.
const ONE: i32 = 1 << 16;
/// Lines through one pixel row for a union of pieces.
const LINES: u32 = 8;
/// Points of a contour that lie closer together count as one, in px. The outline of a letter that is
/// a few pixels tall has many of them.
const DETAIL: f32 = 0.1;
/// Rows summed together, so that a tall shape needs no buffer of its own height.
const BAND: u32 = 64;

/// Pixels `x0..x1`, `y0..y1`.
pub(crate) type PixelArea = (u32, u32, u32, u32);

/// One row of sums. A sum holds how the covered part changes from the pixel on its left, so the
/// running total along the row is the coverage.
struct Row<'a> {
    x0: u32,
    sums: &'a mut [i32],
}

impl Row<'_> {
    /// Add the area to the right of an edge that runs from `left` to `right` while it passes `weight`
    /// (at most 1, negative for an edge going up) of the row.
    fn add(&mut self, left: f32, right: f32, weight: f32) {
        let whole = |part: f32| (part * weight * ONE as f32 + 0.5).floor() as i32;
        let from = self.x0 as f32;
        if left >= from + self.sums.len() as f32 {
            return;
        }
        let first = left.floor().max(from);
        let last = (right.ceil() - 1.0).max(left.floor());
        let span = right - left;
        let mut before = 0;
        let mut pixel = first;
        while pixel <= last {
            let covered = if span > 0.0 {
                let (a, b) = (left.max(pixel), right.min(pixel + 1.0));
                ((pixel - left).max(0.0) + (b - a) * (pixel + 1.0 - (a + b) * 0.5)) / span
            } else {
                pixel + 1.0 - left
            };
            let covered = whole(covered.clamp(0.0, 1.0));
            let index = (pixel - from) as usize;
            let Some(sum) = self.sums.get_mut(index) else {
                return;
            };
            *sum += covered - before;
            before = covered;
            pixel += 1.0;
        }
        if let Some(sum) = self.sums.get_mut((pixel - from) as usize) {
            *sum += whole(1.0) - before;
        }
    }

    /// Turn the sums into coverage `0..=ONE`. Contours lying over each other count once.
    fn finish(&mut self) {
        let mut total = 0_i32;
        for sum in self.sums.iter_mut() {
            total += *sum;
            *sum = total.abs().min(ONE);
        }
    }
}

/// Coverage of a pixel as finished by [`fill_rows`], in `0..=1`.
#[inline]
pub(crate) fn part(cover: i32) -> f32 {
    cover as f32 / ONE as f32
}

/// Call `paint` with the coverage of the pixels `x0..x1` for every row of `area` that the closed
/// `contours`, taken through `matrix`, may touch. Read a value with [`part`].
pub(crate) fn fill_rows(
    contours: &[Vec<(f32, f32)>],
    matrix: Option<&Transform>,
    (x0, y0, x1, y1): PixelArea,
    mut paint: impl FnMut(u32, &[i32]),
) {
    if x1 <= x0 || y1 <= y0 {
        return;
    }
    let at = |p: (f32, f32)| matrix.map_or(p, |m| m.point(p.0, p.1));
    // Top and bottom of every contour; one that cannot be drawn is nowhere.
    let extents: Vec<(f32, f32)> = contours
        .iter()
        .map(|contour| {
            let mut extent = (f32::INFINITY, f32::NEG_INFINITY);
            for point in contour {
                let (x, y) = at(*point);
                if !x.is_finite() || !y.is_finite() {
                    return (f32::INFINITY, f32::NEG_INFINITY);
                }
                extent = (extent.0.min(y), extent.1.max(y));
            }
            extent
        })
        .collect();
    let cols = (x1 - x0) as usize;
    let mut sums = vec![0_i32; cols * BAND.min(y1 - y0) as usize];
    for top in (y0..y1).step_by(BAND as usize) {
        let end = (top + BAND).min(y1);
        let mut touched = false;
        for (contour, extent) in contours.iter().zip(&extents) {
            if contour.len() < 3 || extent.0 >= end as f32 || extent.1 <= top as f32 {
                continue;
            }
            touched = true;
            let last = contour.len() - 1;
            let mut from = at(contour[last]);
            for (index, point) in contour.iter().enumerate() {
                let to = at(*point);
                let near = (to.0 - from.0).abs() < DETAIL && (to.1 - from.1).abs() < DETAIL;
                if near && index != last {
                    continue;
                }
                add_edge(&mut sums, (x0, cols), (top, end), from, to);
                from = to;
            }
        }
        if !touched {
            continue;
        }
        for (y, sums) in (top..end).zip(sums.chunks_exact_mut(cols)) {
            Row { x0, sums }.finish();
            paint(y, sums);
            sums.fill(0);
        }
    }
}

fn add_edge(
    sums: &mut [i32],
    (x0, cols): (u32, usize),
    (top, end): (u32, u32),
    from: (f32, f32),
    to: (f32, f32),
) {
    let (high, low, sign) = if from.1 < to.1 {
        (from, to, 1.0)
    } else {
        (to, from, -1.0)
    };
    if high.1 >= low.1 {
        return;
    }
    let slope = (low.0 - high.0) / (low.1 - high.1);
    let (near, far) = (high.0.min(low.0), high.0.max(low.0));
    let across = |y: f32| (high.0 + (y - high.1) * slope).clamp(near, far);
    let first = high.1.floor().max(top as f32) as u32;
    let last = low.1.ceil().min(end as f32).max(0.0) as u32;
    for y in first..last {
        let (a, b) = (high.1.max(y as f32), low.1.min((y + 1) as f32));
        if b <= a {
            continue;
        }
        let (one, other) = (across(a), across(b));
        let start = (y - top) as usize * cols;
        Row {
            x0,
            sums: &mut sums[start..start + cols],
        }
        .add(one.min(other), one.max(other), (b - a) * sign);
    }
}

/// Coverage of the pixels of an area, one byte each. Nothing is covered beside it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Mask {
    area: PixelArea,
    cover: Vec<u8>,
}

impl Mask {
    fn empty((x0, y0, x1, y1): PixelArea) -> Self {
        let area = (x0, y0, x1.max(x0), y1.max(y0));
        let pixels = (area.2 - x0) as usize * (area.3 - y0) as usize;
        Self {
            area,
            cover: vec![0; pixels],
        }
    }

    /// The closed `contours` in `area` as one shape by the nonzero rule, so that the inner outline
    /// of a letter is a hole in it.
    pub(crate) fn of_contours(contours: &[Vec<(f32, f32)>], area: PixelArea) -> Self {
        let mut mask = Self::empty(area);
        let cols = (mask.area.2 - mask.area.0) as usize;
        fill_rows(contours, None, mask.area, |y, row| {
            let start = (y - area.1) as usize * cols;
            for (out, cover) in mask.cover[start..start + cols].iter_mut().zip(row) {
                *out = (part(*cover) * 255.0 + 0.5) as u8;
            }
        });
        mask
    }

    /// Coverage `0..=1` of a pixel.
    #[inline]
    pub(crate) fn at(&self, px: u32, py: u32) -> f32 {
        let (x0, y0, x1, y1) = self.area;
        if px < x0 || py < y0 || px >= x1 || py >= y1 {
            return 0.0;
        }
        let index = (py - y0) as usize * (x1 - x0) as usize + (px - x0) as usize;
        f32::from(self.cover[index]) / 255.0
    }

    /// The closed `rings` in `area`. Rings side by side leave no seam between them, and where they
    /// lie over each other the pixel is covered once.
    pub(crate) fn of_rings(rings: &[Vec<(f32, f32)>], area: PixelArea) -> Self {
        let mut mask = Self::empty(area);
        let cols = (mask.area.2 - mask.area.0) as usize;
        for ring in rings {
            fill_rows(std::slice::from_ref(ring), None, mask.area, |y, row| {
                let start = (y - area.1) as usize * cols;
                for (out, cover) in mask.cover[start..start + cols].iter_mut().zip(row) {
                    *out = out.saturating_add((part(*cover) * 255.0 + 0.5) as u8);
                }
            });
        }
        mask
    }

    /// The closed `outlines` in `area`, filled together: one inside another that runs the other way
    /// round is a hole.
    pub(crate) fn of_outlines(outlines: &[Vec<(f32, f32)>], area: PixelArea) -> Self {
        let mut mask = Self::empty(area);
        let cols = (mask.area.2 - mask.area.0) as usize;
        fill_rows(outlines, None, mask.area, |y, row| {
            let start = (y - area.1) as usize * cols;
            for (out, cover) in mask.cover[start..start + cols].iter_mut().zip(row) {
                *out = (part(*cover) * 255.0 + 0.5) as u8;
            }
        });
        mask
    }

    /// The union of convex `pieces` in `area`.
    pub(crate) fn of_pieces(pieces: &[Piece], area: PixelArea) -> Self {
        let mut mask = Self::empty(area);
        let (x0, y0, x1, y1) = mask.area;
        let cols = (x1 - x0) as usize;
        if cols == 0 {
            return mask;
        }
        // Pieces from the highest down; those the lines have reached are `open`.
        let mut waiting: Vec<(f32, f32, &Piece)> = pieces
            .iter()
            .map(|piece| {
                let (_, _, top, bottom) = piece.bounds();
                (top, bottom, piece)
            })
            .filter(|(top, bottom, _)| *top < y1 as f32 && *bottom > y0 as f32)
            .collect();
        waiting.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
        let mut open: Vec<(f32, &Piece)> = Vec::new();
        let mut spans: Vec<(f32, f32)> = Vec::new();
        let mut sums = vec![0_i32; cols];
        let share = 1.0 / LINES as f32;
        for (y, out) in (y0..y1).zip(mask.cover.chunks_exact_mut(cols)) {
            let mut row = Row {
                x0,
                sums: &mut sums,
            };
            let mut touched = false;
            for line in 0..LINES {
                let at = y as f32 + (line as f32 + 0.5) * share;
                while let Some((_, bottom, piece)) = waiting.pop_if(|(top, _, _)| *top <= at) {
                    open.push((bottom, piece));
                }
                open.retain(|(bottom, _)| *bottom >= at);
                spans.clear();
                spans.extend(open.iter().filter_map(|(_, piece)| piece.span(at)));
                spans.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
                let mut spans = spans.iter().copied();
                let Some(mut span) = spans.next() else {
                    continue;
                };
                touched = true;
                for next in spans.chain([(f32::INFINITY, f32::INFINITY)]) {
                    if next.0 <= span.1 {
                        span.1 = span.1.max(next.1);
                        continue;
                    }
                    row.add(span.0, span.0, share);
                    row.add(span.1, span.1, -share);
                    span = next;
                }
            }
            if touched {
                row.finish();
                for (out, cover) in out.iter_mut().zip(&sums) {
                    *out = (part(*cover) * 255.0 + 0.5) as u8;
                }
                sums.fill(0);
            }
        }
        mask
    }

    /// The coverage of every pixel, `0..=1`, row by row.
    pub(crate) fn values(&self) -> Vec<f32> {
        self.cover.iter().map(|c| f32::from(*c) / 255.0).collect()
    }

    /// Put this mask and one over the same area together, pixel by pixel.
    pub(crate) fn combine(mut self, other: &Self, mix: impl Fn(u8, u8) -> u8) -> Self {
        debug_assert_eq!(self.area, other.area);
        for (a, b) in self.cover.iter_mut().zip(&other.cover) {
            *a = mix(*a, *b);
        }
        self
    }

    /// This mask, cut along `edge`, together with another one cut along `other_edge`. In a pixel that
    /// both edges cross the two lie side by side, so they add up; anywhere else they lie over each
    /// other, and the pixel counts once.
    pub(crate) fn beside(mut self, edge: &Self, other: &Self, other_edge: &Self) -> Self {
        debug_assert!(
            [edge, other, other_edge]
                .iter()
                .all(|mask| mask.area == self.area)
        );
        let crossed = |cover: u8| cover > 0 && cover < 255;
        let edges = edge.cover.iter().zip(&other_edge.cover);
        for ((a, b), (one, two)) in self.cover.iter_mut().zip(&other.cover).zip(edges) {
            *a = if crossed(*one) && crossed(*two) {
                a.saturating_add(*b)
            } else {
                (*a).max(*b)
            };
        }
        self
    }
}

/// One convex piece of a stroke.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Piece {
    Poly(Vec<(f32, f32)>),
    Disc((f32, f32), f32),
}

impl Piece {
    /// Left, right, top and bottom.
    pub(crate) fn bounds(&self) -> (f32, f32, f32, f32) {
        match self {
            Self::Poly(points) => bounds(points),
            Self::Disc((cx, cy), r) => (cx - r, cx + r, cy - r, cy + r),
        }
    }

    pub(crate) fn contains(&self, x: f32, y: f32) -> bool {
        match self {
            Self::Disc((cx, cy), r) => (x - cx).hypot(y - cy) <= *r,
            Self::Poly(points) => {
                let (mut pos, mut neg) = (false, false);
                for i in 0..points.len() {
                    let (a, b) = (points[i], points[(i + 1) % points.len()]);
                    let cross = (b.0 - a.0) * (y - a.1) - (b.1 - a.1) * (x - a.0);
                    pos |= cross > 0.0;
                    neg |= cross < 0.0;
                }
                !(pos && neg)
            }
        }
    }

    /// Where the line at height `y` runs through the piece.
    fn span(&self, y: f32) -> Option<(f32, f32)> {
        match self {
            Self::Disc((cx, cy), r) => {
                let half = r * r - (y - cy) * (y - cy);
                (half > 0.0).then(|| (cx - half.sqrt(), cx + half.sqrt()))
            }
            Self::Poly(points) => {
                let mut span = (f32::INFINITY, f32::NEG_INFINITY);
                let mut from = *points.last()?;
                for to in points {
                    let (high, low) = if from.1 < to.1 {
                        (from, *to)
                    } else {
                        (*to, from)
                    };
                    if high.1 <= y && y < low.1 {
                        let x = high.0 + (y - high.1) / (low.1 - high.1) * (low.0 - high.0);
                        span = (span.0.min(x), span.1.max(x));
                    }
                    from = *to;
                }
                (span.0 < span.1).then_some(span)
            }
        }
    }
}

/// Left, right, top and bottom of some points.
pub(crate) fn bounds(points: &[(f32, f32)]) -> (f32, f32, f32, f32) {
    let mut b = (
        f32::INFINITY,
        f32::NEG_INFINITY,
        f32::INFINITY,
        f32::NEG_INFINITY,
    );
    for (px, py) in points {
        b.0 = b.0.min(*px);
        b.1 = b.1.max(*px);
        b.2 = b.2.min(*py);
        b.3 = b.3.max(*py);
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Part of the pixel inside the contours, by 64 x 64 points and the nonzero rule.
    fn counted(contours: &[Vec<(f32, f32)>], px: u32, py: u32) -> f32 {
        let mut inside = 0;
        for i in 0..64 * 64 {
            let x = px as f32 + ((i % 64) as f32 + 0.5) / 64.0;
            let y = py as f32 + ((i / 64) as f32 + 0.5) / 64.0;
            let mut wind = 0;
            for contour in contours {
                for (index, &(x0, y0)) in contour.iter().enumerate() {
                    let (x1, y1) = contour[(index + 1) % contour.len()];
                    let cross = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0);
                    if y0 <= y && y1 > y && cross > 0.0 {
                        wind += 1;
                    } else if y1 <= y && y0 > y && cross < 0.0 {
                        wind -= 1;
                    }
                }
            }
            inside += i32::from(wind != 0);
        }
        inside as f32 / 4096.0
    }

    fn rows(contours: &[Vec<(f32, f32)>], area: PixelArea) -> Vec<Vec<i32>> {
        let cols = (area.2 - area.0) as usize;
        let mut out = vec![vec![0; cols]; (area.3 - area.1) as usize];
        fill_rows(contours, None, area, |y, row| {
            out[(y - area.1) as usize].copy_from_slice(row);
        });
        out
    }

    /// A ring with a hole, a flat triangle and a thin sliver, none of them on whole pixels.
    fn shapes() -> Vec<Vec<(f32, f32)>> {
        let ring = |cx: f32, cy: f32, r: f32, way: f32| -> Vec<(f32, f32)> {
            (0..40)
                .map(|i| {
                    let angle = way * i as f32 / 40.0 * std::f32::consts::TAU;
                    (cx + r * angle.cos(), cy + r * angle.sin())
                })
                .collect()
        };
        vec![
            ring(14.3, 13.7, 11.2, 1.0),
            ring(14.3, 13.7, 6.4, -1.0),
            vec![(28.2, 4.1), (45.9, 5.3), (30.5, 5.9)],
            vec![(30.1, 9.0), (30.4, 9.0), (36.2, 70.3), (35.9, 70.3)],
        ]
    }

    #[test]
    fn coverage_is_the_area_of_the_shape_in_the_pixel() {
        let shapes = shapes();
        for (y, row) in rows(&shapes, (0, 0, 48, 72)).iter().enumerate() {
            for (x, cover) in row.iter().enumerate() {
                let (found, wanted) = (part(*cover), counted(&shapes, x as u32, y as u32));
                assert!(
                    (found - wanted).abs() < 0.03,
                    "pixel {x},{y}: {found} instead of {wanted}"
                );
            }
        }
    }

    #[test]
    fn a_part_of_the_area_has_exactly_the_values_of_the_whole() {
        let whole = rows(&shapes(), (0, 0, 48, 72));
        let (x0, y0, x1, y1) = (9, 5, 33, 68);
        for (y, row) in rows(&shapes(), (x0, y0, x1, y1)).iter().enumerate() {
            let wanted = &whole[y + y0 as usize][x0 as usize..x1 as usize];
            assert_eq!(row, wanted, "row {y}");
        }
    }

    #[test]
    fn whole_pixels_are_covered_whole_and_the_ones_beside_them_not_at_all() {
        let square = vec![vec![(2.0, 2.0), (6.0, 2.0), (6.0, 5.0), (2.0, 5.0)]];
        for (y, row) in rows(&square, (0, 0, 8, 8)).iter().enumerate() {
            for (x, cover) in row.iter().enumerate() {
                let inside = (2..6).contains(&x) && (2..5).contains(&y);
                assert_eq!(*cover, if inside { ONE } else { 0 }, "pixel {x},{y}");
            }
        }
    }

    #[test]
    fn contours_over_each_other_count_once_and_broken_ones_draw_nothing() {
        let square = vec![(1.0, 1.0), (5.0, 1.0), (5.0, 5.0), (1.0, 5.0)];
        let twice = rows(&[square.clone(), square.clone()], (0, 0, 8, 8));
        assert_eq!(twice, rows(std::slice::from_ref(&square), (0, 0, 8, 8)));
        let mut broken = square;
        broken[2].0 = f32::NAN;
        let none = rows(&[broken, vec![(0.0, 0.0), (4.0, 4.0)]], (0, 0, 8, 8));
        assert!(none.iter().flatten().all(|cover| *cover == 0));
    }

    #[test]
    fn pieces_make_one_shape_without_seams_or_darker_joints() {
        // Two halves of a tilted bar and a disc on the joint, which touches both edges of the bar.
        let bar = |from: f32, to: f32| {
            let (dx, dy) = (0.8, 0.6);
            let at =
                |along: f32, off: f32| (5.0 + dx * along - dy * off, 5.0 + dy * along + dx * off);
            Piece::Poly(vec![
                at(from, -2.0),
                at(to, -2.0),
                at(to, 2.0),
                at(from, 2.0),
            ])
        };
        let area = (0, 0, 32, 28);
        let whole = Mask::of_pieces(&[bar(0.0, 24.0)], area);
        let joined = [
            bar(0.0, 11.3),
            bar(11.3, 24.0),
            Piece::Disc((5.0 + 0.8 * 11.3, 5.0 + 0.6 * 11.3), 2.0),
        ];
        let joined = Mask::of_pieces(&joined, area);
        let mut partial = 0;
        for y in 0..28 {
            for x in 0..32 {
                let (a, b) = (whole.at(x, y), joined.at(x, y));
                assert!((a - b).abs() < 0.02, "pixel {x},{y}: {b} instead of {a}");
                partial += u32::from(a > 0.0 && a < 1.0);
            }
        }
        assert!(partial > 30, "the edge is soft in {partial} pixels");
        assert_eq!(whole.at(40, 3), 0.0);
    }

    #[test]
    fn rings_side_by_side_leave_no_seam() {
        let rect = |x0: f32, x1: f32| vec![(x0, 1.0), (x1, 1.0), (x1, 6.0), (x0, 6.0)];
        let mask = Mask::of_rings(&[rect(1.0, 4.4), rect(4.4, 8.0)], (0, 0, 10, 8));
        assert!((mask.at(4, 3) - 1.0).abs() < 0.01, "{}", mask.at(4, 3));
        assert_eq!((mask.at(0, 3), mask.at(1, 3)), (0.0, 1.0));
    }
}
