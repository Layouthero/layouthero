//! The pixels of an image layer (a node with an `asset_ref`), stretched to its box.
//!
//! An upright layer covers whole canvas pixels: its asset is resampled once to exactly the pixels
//! whose centres lie in the box, and painting copies them. A turned layer samples the asset, reduced
//! to about the size of its box, at every pixel. Both copies are kept, so drawing a part of the
//! canvas again gives the same pixels and costs only that part.

use crate::assets::{self, AssetState, Bitmap};
use crate::surface_paint::{MISSING_STRIPES, UNDECODABLE_STRIPES, placeholder};
use lh_core::surface::{ImageAdjust, Rgba, apply_image_adjust};
use std::cell::LazyCell;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};

/// Resampled copies kept for later frames, in bytes of RGBA.
const MAX_KEPT_BYTES: usize = 64 * 1024 * 1024;
/// A box that needs a larger copy than this is sampled pixel by pixel instead.
const MAX_COPY_BYTES: usize = 32 * 1024 * 1024;

/// An asset resampled to `width` x `height` and colour corrected.
struct Copy {
    bitmap: Arc<Bitmap>,
    opaque: bool,
}

#[derive(PartialEq, Clone)]
struct CopyKey {
    /// Version of the registered asset; a new registration has another one.
    version: u64,
    size: (u32, u32),
    adjust: Option<ImageAdjust>,
}

#[derive(Default)]
struct Kept {
    /// Least recently used first.
    copies: VecDeque<(CopyKey, usize, Arc<Copy>)>,
    bytes: usize,
}

fn kept() -> &'static Mutex<Kept> {
    static KEPT: OnceLock<Mutex<Kept>> = OnceLock::new();
    KEPT.get_or_init(|| Mutex::new(Kept::default()))
}

/// Let go of the copies made from an asset version that is no longer registered.
pub(crate) fn forget(version: u64) {
    let mut kept = kept().lock().unwrap_or_else(|err| err.into_inner());
    kept.copies.retain(|(key, _, _)| key.version != version);
    kept.bytes = kept.copies.iter().map(|(_, bytes, _)| bytes).sum();
}

fn copy_of(source: &Arc<Bitmap>, key: CopyKey) -> Arc<Copy> {
    {
        let mut kept = kept().lock().unwrap_or_else(|err| err.into_inner());
        if let Some(at) = kept.copies.iter().position(|(have, _, _)| *have == key)
            && let Some(entry) = kept.copies.remove(at)
        {
            let copy = entry.2.clone();
            kept.copies.push_back(entry);
            return copy;
        }
    }
    let same_size = (source.width, source.height) == key.size;
    // An untouched asset is shared, not copied, and counts as nothing.
    let (bitmap, bytes) = if same_size && key.adjust.is_none() {
        (source.clone(), 0)
    } else {
        let mut bitmap = if same_size {
            Bitmap {
                width: source.width,
                height: source.height,
                rgba: source.rgba.clone(),
            }
        } else {
            resample(source, key.size)
        };
        if let Some(adjust) = &key.adjust {
            for pixel in bitmap.rgba.chunks_exact_mut(4) {
                let out = apply_image_adjust(rgba(pixel), adjust);
                pixel.copy_from_slice(&[out.r, out.g, out.b, out.a]);
            }
        }
        let bytes = bitmap.rgba.len();
        (Arc::new(bitmap), bytes)
    };
    let opaque = bitmap.rgba.chunks_exact(4).all(|pixel| pixel[3] == 255);
    let copy = Arc::new(Copy { bitmap, opaque });
    let mut kept = kept().lock().unwrap_or_else(|err| err.into_inner());
    kept.bytes += bytes;
    kept.copies.push_back((key, bytes, copy.clone()));
    while kept.bytes > MAX_KEPT_BYTES
        && kept.copies.len() > 1
        && let Some((_, freed, _)) = kept.copies.pop_front()
    {
        kept.bytes -= freed;
    }
    copy
}

fn rgba(pixel: &[u8]) -> Rgba {
    Rgba {
        r: pixel[0],
        g: pixel[1],
        b: pixel[2],
        a: pixel[3],
    }
}

/// Source pixels and weights of every output pixel along one axis: the covered span when the image
/// shrinks, the two neighbours when it grows. The weights of one pixel sum to 1.
fn taps(from: u32, to: u32) -> Vec<(u32, Vec<f32>)> {
    let step = f64::from(from) / f64::from(to);
    (0..to)
        .map(|i| {
            if step >= 1.0 {
                let (start, end) = (f64::from(i) * step, f64::from(i + 1) * step);
                let first = (start.floor() as u32).min(from - 1);
                let last = ((end.ceil() as u32).max(first + 1)).min(from);
                let mut weights: Vec<f32> = (first..last)
                    .map(|s| {
                        let covered = end.min(f64::from(s + 1)) - start.max(f64::from(s));
                        covered.max(0.0) as f32
                    })
                    .collect();
                let sum: f32 = weights.iter().sum();
                weights.iter_mut().for_each(|w| *w /= sum);
                (first, weights)
            } else {
                let centre = ((f64::from(i) + 0.5) * step - 0.5).clamp(0.0, f64::from(from - 1));
                let first = centre.floor() as u32;
                let part = (centre - f64::from(first)) as f32;
                if part > 0.0 && first + 1 < from {
                    (first, vec![1.0 - part, part])
                } else {
                    (first, vec![1.0])
                }
            }
        })
        .collect()
}

/// A straight-alpha texel from colour sums weighted by alpha. Adding a half and cutting off rounds
/// like `f32::round` does here, which WebAssembly has no instruction for: it is a slow call.
fn texel(sum: [f32; 4]) -> [u8; 4] {
    let alpha = sum[3];
    if alpha <= 0.0 {
        return [0; 4];
    }
    let channel = |c: f32| (c / alpha + 0.5) as u8;
    [
        channel(sum[0]),
        channel(sum[1]),
        channel(sum[2]),
        (alpha + 0.5) as u8,
    ]
}

// A browser runs a WebAssembly function in quickly made code first and changes to the optimised code at
// the next call. So the work of one row is a call of its own: as one loop over the whole picture, the
// first large picture of a session was drawn in the slow code to its end.

/// One source row reduced or grown to the output columns: colour weighted by alpha, and alpha.
#[inline(never)]
fn reduce_row(line: &[u8], columns: &[(u32, Vec<f32>)]) -> Vec<[f32; 4]> {
    columns
        .iter()
        .map(|(first, weights)| {
            let mut sum = [0.0_f32; 4];
            let texels = line[*first as usize * 4..].chunks_exact(4);
            for (texel, weight) in texels.zip(weights) {
                let alpha = f32::from(texel[3]) * weight;
                sum[0] += f32::from(texel[0]) * alpha;
                sum[1] += f32::from(texel[1]) * alpha;
                sum[2] += f32::from(texel[2]) * alpha;
                sum[3] += alpha;
            }
            sum
        })
        .collect()
}

/// An output row between two source rows, all of it opaque: nothing to divide by.
#[inline(never)]
fn mix_opaque_rows(
    above: &[[f32; 4]],
    below: &[[f32; 4]],
    (near, far): (f32, f32),
    out: &mut Vec<u8>,
) {
    let (near, far) = (near / 255.0, far / 255.0);
    for (above, below) in above.iter().zip(below) {
        let channel = |c: usize| (above[c] * near + below[c] * far + 0.5) as u8;
        out.extend_from_slice(&[channel(0), channel(1), channel(2), 255]);
    }
}

/// An output row between two source rows with see-through parts.
#[inline(never)]
fn mix_rows(above: &[[f32; 4]], below: &[[f32; 4]], (near, far): (f32, f32), out: &mut Vec<u8>) {
    for (above, below) in above.iter().zip(below) {
        out.extend_from_slice(&texel(std::array::from_fn(|c| {
            above[c] * near + below[c] * far
        })));
    }
}

/// `source` at another size. Colour is weighted by alpha, so a see-through edge keeps its colour.
fn resample(source: &Bitmap, (width, height): (u32, u32)) -> Bitmap {
    // Only an output row made of two source rows asks, and a much smaller picture has none.
    let opaque = LazyCell::new(|| source.rgba.chunks_exact(4).all(|pixel| pixel[3] == 255));
    let columns = taps(source.width, width);
    let rows = taps(source.height, height);
    let stride = source.width as usize * 4;
    let across = |row: u32| {
        let line = &source.rgba[row as usize * stride..][..stride];
        reduce_row(line, &columns)
    };
    // Source rows already reduced; an output row needs only the few it covers.
    let mut ready: VecDeque<(u32, Vec<[f32; 4]>)> = VecDeque::new();
    let mut out = Vec::with_capacity(width as usize * height as usize * 4);
    for (first, weights) in &rows {
        while ready.front().is_some_and(|(row, _)| row < first) {
            ready.pop_front();
        }
        for row in (*first..).take(weights.len()) {
            if ready.back().is_none_or(|(last, _)| *last < row) {
                ready.push_back((row, across(row)));
            }
        }
        let line = |row: u32| {
            let found = ready.iter().find(|(have, _)| *have == row);
            found.map_or(&[][..], |(_, line)| line.as_slice())
        };
        // Growing mixes two rows at most: one pass, without a sum kept in memory. Without alpha there
        // is nothing to divide by.
        if let [near, far] = weights[..] {
            let (above, below) = (line(*first), line(first + 1));
            if *opaque {
                mix_opaque_rows(above, below, (near, far), &mut out);
            } else {
                mix_rows(above, below, (near, far), &mut out);
            }
            continue;
        }
        let mut sum = vec![[0.0_f32; 4]; width as usize];
        for (row, weight) in (*first..).zip(weights) {
            for (total, part) in sum.iter_mut().zip(line(row)) {
                for (total, part) in total.iter_mut().zip(part) {
                    *total += part * weight;
                }
            }
        }
        for total in sum {
            out.extend_from_slice(&texel(total));
        }
    }
    Bitmap {
        width,
        height,
        rgba: out,
    }
}

/// First pixel whose centre is not before `edge`.
fn first_pixel(edge: f32) -> i64 {
    (edge - 0.5).ceil() as i64
}

enum Ink {
    /// One texel per canvas pixel; the first one lies at this pixel.
    Pixels(Arc<Copy>, (i64, i64)),
    /// Sampled at the place of the pixel in the box.
    Sampled(Arc<Copy>),
    /// Too large to copy: sampled from the asset itself.
    Direct(Arc<Bitmap>, Option<ImageAdjust>),
    Stripes([Rgba; 2]),
}

/// What an image layer shows inside its box.
pub(crate) struct LayerPicture {
    ink: Ink,
    origin: (f32, f32),
    size: (f32, f32),
}

impl LayerPicture {
    /// The picture of asset `id` in the box `x, y, w, h`. `upright` means the box is in canvas px.
    /// A missing or damaged asset shows the striped placeholder. `None`: one see-through pixel, which
    /// stands for a picture that is still being decoded, so there is nothing to scale or paint.
    pub(crate) fn of(
        id: &str,
        adjust: Option<&ImageAdjust>,
        (x, y, w, h): (f32, f32, f32, f32),
        upright: bool,
    ) -> Option<Self> {
        let found = assets::lookup_layer(id);
        if let Some(AssetState::Ready(bitmap)) = found.as_ref().map(|found| &found.state)
            && matches!(bitmap.rgba[..], [_, _, _, 0])
        {
            return None;
        }
        let interrupted = found.as_ref().is_some_and(|f| f.interrupted.is_some());
        let ink = match found.map(|found| (found.state, found.version)) {
            None => Ink::Stripes(MISSING_STRIPES),
            Some((AssetState::Undecodable(_), _)) => Ink::Stripes(UNDECODABLE_STRIPES),
            Some((AssetState::Ready(bitmap), version)) => {
                let place = (first_pixel(x), first_pixel(y));
                let (columns, rows) = if upright {
                    (first_pixel(x + w) - place.0, first_pixel(y + h) - place.1)
                } else {
                    let fit = |edge: f32, texels: u32| {
                        (edge.round() as i64).clamp(1, i64::from(texels).max(1))
                    };
                    (fit(w, bitmap.width), fit(h, bitmap.height))
                };
                let size = (
                    u32::try_from(columns.max(1)).unwrap_or(u32::MAX),
                    u32::try_from(rows.max(1)).unwrap_or(u32::MAX),
                );
                let mut adjust = adjust.cloned();
                if interrupted && let Some(adjust) = &mut adjust {
                    // The last good picture is corrected itself; the stored flat colour is for
                    // hosts that have no such picture.
                    adjust.decode = "ok".to_string();
                }
                let bytes = u64::from(size.0) * u64::from(size.1) * 4;
                let shared = size == (bitmap.width, bitmap.height) && adjust.is_none();
                if bytes > MAX_COPY_BYTES as u64 && !shared {
                    Ink::Direct(bitmap, adjust)
                } else {
                    let copy = copy_of(
                        &bitmap,
                        CopyKey {
                            version,
                            size,
                            adjust,
                        },
                    );
                    if upright {
                        Ink::Pixels(copy, place)
                    } else {
                        Ink::Sampled(copy)
                    }
                }
            }
        };
        Some(Self {
            ink,
            origin: (x, y),
            size: (w, h),
        })
    }

    /// Colour at the point `lx, ly` of the box, for the canvas pixel `px, py`.
    pub(crate) fn at(&self, (lx, ly): (f32, f32), (px, py): (u32, u32)) -> Rgba {
        let (u, v) = (
            (lx - self.origin.0) / self.size.0,
            (ly - self.origin.1) / self.size.1,
        );
        let sampled = |bitmap: &Bitmap| {
            let c = bitmap.sample_bilinear(u * bitmap.width as f32, v * bitmap.height as f32);
            let [r, g, b, a] = c.map(|c| c.round().clamp(0.0, 255.0) as u8);
            Rgba { r, g, b, a }
        };
        match &self.ink {
            Ink::Pixels(copy, (x0, y0)) => {
                let bitmap = &copy.bitmap;
                let col = (i64::from(px) - x0).clamp(0, i64::from(bitmap.width) - 1) as usize;
                let row = (i64::from(py) - y0).clamp(0, i64::from(bitmap.height) - 1) as usize;
                rgba(&bitmap.rgba[(row * bitmap.width as usize + col) * 4..][..4])
            }
            Ink::Sampled(copy) => sampled(&copy.bitmap),
            Ink::Direct(bitmap, adjust) => {
                let color = sampled(bitmap);
                adjust
                    .as_ref()
                    .map_or(color, |adjust| apply_image_adjust(color, adjust))
            }
            Ink::Stripes(stripes) => placeholder(*stripes, u, v, self.size),
        }
    }

    /// Opaque RGBA bytes for the pixels `from..to` of row `py`, when they can be copied as they are.
    pub(crate) fn opaque_run(&self, py: u32, (from, to): (u32, u32)) -> Option<&[u8]> {
        let Ink::Pixels(copy, (x0, y0)) = &self.ink else {
            return None;
        };
        let bitmap = &copy.bitmap;
        if !copy.opaque || from >= to {
            return None;
        }
        let row = usize::try_from(i64::from(py) - y0).ok()?;
        let first = usize::try_from(i64::from(from) - x0).ok()?;
        let last = usize::try_from(i64::from(to) - x0).ok()?;
        if row >= bitmap.height as usize || last > bitmap.width as usize {
            return None;
        }
        let start = row * bitmap.width as usize;
        bitmap.rgba.get((start + first) * 4..(start + last) * 4)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bitmap(width: u32, height: u32, texel: impl Fn(u32, u32) -> [u8; 4]) -> Bitmap {
        let rgba = (0..height)
            .flat_map(|y| (0..width).map(move |x| (x, y)))
            .flat_map(|(x, y)| texel(x, y))
            .collect();
        Bitmap::new(width, height, rgba).unwrap()
    }

    #[test]
    fn shrinking_averages_every_covered_texel() {
        let source = bitmap(4, 2, |x, _| [if x % 2 == 0 { 0 } else { 200 }, 0, 0, 255]);
        let small = resample(&source, (2, 1));
        assert_eq!(small.rgba, [100, 0, 0, 255, 100, 0, 0, 255]);
        // 3 -> 2: each output pixel covers one texel and half of the middle one.
        let uneven = resample(
            &bitmap(3, 1, |x, _| [[0, 90, 180][x as usize], 0, 0, 255]),
            (2, 1),
        );
        assert_eq!((uneven.rgba[0], uneven.rgba[4]), (30, 150));
    }

    #[test]
    fn see_through_texels_do_not_darken_their_neighbours() {
        let source = bitmap(
            2,
            1,
            |x, _| if x == 0 { [250, 10, 10, 255] } else { [0; 4] },
        );
        assert_eq!(resample(&source, (1, 1)).rgba, [250, 10, 10, 128]);
    }

    #[test]
    fn growing_keeps_the_edges_and_blends_between() {
        let source = bitmap(2, 1, |x, _| [x as u8 * 200, 0, 0, 255]);
        let big = resample(&source, (4, 1));
        let reds: Vec<u8> = big.rgba.chunks_exact(4).map(|p| p[0]).collect();
        assert_eq!(reds, [0, 50, 150, 200]);
    }

    #[test]
    fn an_opaque_image_grows_like_one_with_alpha() {
        // One see-through texel in a far corner sends the whole image down the slower path.
        let source = |corner| {
            bitmap(9, 7, |x, y| {
                let alpha = if (x, y) == (8, 6) { corner } else { 255 };
                [(x * 28) as u8, (y * 40) as u8, (x * y * 5) as u8, alpha]
            })
        };
        let opaque = resample(&source(255), (40, 31));
        let other = resample(&source(254), (40, 31));
        for (at, (a, b)) in opaque.rgba.iter().zip(&other.rgba).enumerate() {
            let (column, row) = (at / 4 % 40, at / 160);
            if column < 32 || row < 24 {
                assert!(a.abs_diff(*b) <= 1, "{column},{row}: {a} {b}");
            }
        }
    }

    #[test]
    fn a_box_too_large_to_copy_is_sampled_and_corrected() {
        assets::register_rgba("picture-huge", 1, 1, vec![100, 100, 100, 255]).unwrap();
        let adjust = ImageAdjust {
            exposure: 1.0,
            saturation: 0.0,
            contrast: 0.0,
            decode: "ok".to_string(),
            last_good: None,
        };
        let picture = LayerPicture::of(
            "picture-huge",
            Some(&adjust),
            (0.0, 0.0, 9000.0, 9000.0),
            true,
        )
        .unwrap();
        assert!(matches!(picture.ink, Ink::Direct(..)));
        assert_eq!(picture.at((10.0, 10.0), (10, 10)).r, 200);
    }

    #[test]
    fn a_picture_that_is_still_decoding_costs_nothing_and_paints_nothing() {
        use crate::box_shape::Clip;
        use crate::surface_paint::paint_box;
        use lh_core::surface::{CornerRadii, NodeSurface, ShadowEffect, StrokeAlign, StrokeLayer};
        assets::register_rgba("picture-pending", 1, 1, vec![9, 9, 9, 0]).unwrap();
        // The same nothing in more texels goes the whole way: scaled and mixed pixel by pixel.
        assets::register_rgba("picture-clear", 2, 1, vec![9, 9, 9, 0, 9, 9, 9, 0]).unwrap();
        let place = (0.0, 0.0, 40.0, 30.0);
        assert!(LayerPicture::of("picture-pending", None, place, true).is_none());
        assert!(LayerPicture::of("picture-clear", None, place, true).is_some());
        let version = assets::layer_version("picture-pending");
        let held = kept().lock().unwrap();
        assert!(held.copies.iter().all(|(key, _, _)| key.version != version));
        drop(held);

        let ink = |r, a| Rgba { r, g: 40, b: 80, a };
        let styled = NodeSurface {
            corners: Some(CornerRadii {
                radii: [6.0; 4],
                smooth: 0.0,
                proportion_lock: true,
            }),
            shadows: Some(vec![ShadowEffect {
                behind: None,
                id: "s".to_string(),
                visible: true,
                kind: "inner".to_string(),
                blur: 4.0,
                spread: 1.0,
                offset_x: 1.0,
                offset_y: 2.0,
                color: ink(10, 120),
                color_token: None,
                color_opacity: None,
            }]),
            strokes: Some(vec![StrokeLayer {
                id: "k".to_string(),
                visible: true,
                thickness: 2.0,
                align: StrokeAlign::Center,
                cap: "butt".to_string(),
                join: "miter".to_string(),
                dash: Vec::new(),
                color: ink(200, 180),
                dash_fit: None,
                paint: None,
                sides: None,
                color_token: None,
                color_opacity: None,
                width_token: None,
            }]),
            ..NodeSurface::default()
        };
        let plain = NodeSurface::default();
        let paints = [
            lh_core::Paint::None,
            lh_core::Paint::Solid {
                r: 90,
                g: 120,
                b: 30,
                a: 130,
            },
        ];
        for (paint, surface) in paints
            .iter()
            .flat_map(|paint| [(paint, &styled), (paint, &plain)])
        {
            let drawn = |image: &str| {
                let mut buf: Vec<u8> = (0..50 * 40 * 4).map(|i| (i * 7 % 256) as u8).collect();
                let clip = Clip::default();
                let kind = lh_core::NodeKind::Image;
                let at = (4.5, 3.0, 40.0, 30.0);
                paint_box(
                    &mut buf,
                    (50, 40),
                    at,
                    None,
                    kind,
                    paint,
                    surface,
                    Some(image),
                    clip,
                );
                buf
            };
            assert_eq!(drawn("picture-pending"), drawn("picture-clear"));
        }
    }
}
