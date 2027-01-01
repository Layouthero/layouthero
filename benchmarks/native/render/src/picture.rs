//! The pixels of an image layer (a node with an `asset_ref`), stretched to its box.
//!
//! An upright layer covers whole canvas pixels: its asset is resampled once to exactly the pixels
//! whose centres lie in the box, and painting copies them. A turned layer samples the asset, reduced
//! to about the size of its box, at every pixel. Both copies are kept, so drawing a part of the
//! canvas again gives the same pixels and costs only that part.

use crate::assets::{self, AssetState, Bitmap, Texels};
use crate::surface_paint::{MISSING_STRIPES, UNDECODABLE_STRIPES, placeholder};
use lh_core::surface::{ImageAdjust, Rgba, apply_image_adjust};
use std::cell::{Cell, LazyCell, RefCell};
use std::collections::VecDeque;
use std::ops::Range;
use std::rc::Rc;
use std::sync::{Arc, Mutex, OnceLock};

/// Resampled copies kept for later frames, in bytes of RGBA.
const MAX_KEPT_BYTES: usize = 64 * 1024 * 1024;
/// A box that needs a larger copy than this is sampled pixel by pixel instead, or, when it is to be
/// sharp, copied one part at a time.
const MAX_COPY_BYTES: usize = 32 * 1024 * 1024;
/// The side of one such part.
const PART: u32 = 256;

/// How pictures are brought to another size. `Smooth` is what the canvas shows.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Resampling {
    /// Area average when a picture shrinks, bilinear when it grows.
    #[default]
    Smooth,
    /// Lanczos, three lobes: harder edges.
    Sharp,
    /// The nearest texel: pixel art stays pixel art.
    Pixels,
}

thread_local! {
    static RESAMPLING: Cell<Resampling> = const { Cell::new(Resampling::Smooth) };
}

/// Draw with another resampling, for a picture that goes to a file.
pub fn with_resampling<T>(resampling: Resampling, draw: impl FnOnce() -> T) -> T {
    struct Restore(Resampling);
    impl Drop for Restore {
        fn drop(&mut self) {
            RESAMPLING.set(self.0);
        }
    }
    let _restore = Restore(RESAMPLING.replace(resampling));
    draw()
}

pub(crate) fn resampling() -> Resampling {
    RESAMPLING.get()
}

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
    resampling: Resampling,
    /// Which part of a copy too large to keep whole, counted in parts across and down.
    part: Option<(u32, u32)>,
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
    let same_size = key.part.is_none() && (source.width, source.height) == key.size;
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
            let (width, height) = key.size;
            let of = |part: u32, side: u32| part * PART..((part + 1) * PART).min(side);
            let (columns, rows) = key.part.map_or((0..width, 0..height), |(across, down)| {
                (of(across, width), of(down, height))
            });
            resample_part(source, key.size, (columns, rows), key.resampling)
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

/// The part read last, and where it lies.
type LastPart = Option<((u32, u32), Arc<Copy>)>;

/// A copy too large to keep whole. Each part is made when a pixel of it is first read, with the
/// weights the whole copy would use, so it has the same pixels.
pub(crate) struct Parts {
    source: Arc<Bitmap>,
    version: u64,
    size: (u32, u32),
    adjust: Option<ImageAdjust>,
    resampling: Resampling,
    last: RefCell<LastPart>,
}

impl Parts {
    fn new(
        source: Arc<Bitmap>,
        version: u64,
        size: (u32, u32),
        adjust: Option<ImageAdjust>,
        resampling: Resampling,
    ) -> Self {
        Self {
            source,
            version,
            size,
            adjust,
            resampling,
            last: RefCell::new(None),
        }
    }
}

impl Texels for Parts {
    fn size(&self) -> (u32, u32) {
        self.size
    }

    fn texel(&self, x: i64, y: i64) -> [f32; 4] {
        let x = x.clamp(0, i64::from(self.size.0) - 1) as u32;
        let y = y.clamp(0, i64::from(self.size.1) - 1) as u32;
        let part = (x / PART, y / PART);
        let (column, row) = (i64::from(x % PART), i64::from(y % PART));
        let mut last = self.last.borrow_mut();
        if let Some((have, copy)) = last.as_ref()
            && *have == part
        {
            return copy.bitmap.texel(column, row);
        }
        let key = CopyKey {
            version: self.version,
            size: self.size,
            adjust: self.adjust.clone(),
            resampling: self.resampling,
            part: Some(part),
        };
        let copy = copy_of(&self.source, key);
        let texel = copy.bitmap.texel(column, row);
        *last = Some((part, copy));
        texel
    }
}

/// An image fill brought to the size it is drawn at.
#[derive(Clone)]
pub(crate) enum Dense {
    Whole(Arc<Bitmap>),
    Parts(Rc<Parts>),
}

impl Texels for Dense {
    fn size(&self) -> (u32, u32) {
        match self {
            Self::Whole(bitmap) => (bitmap.width, bitmap.height),
            Self::Parts(parts) => parts.size,
        }
    }

    fn texel(&self, x: i64, y: i64) -> [f32; 4] {
        match self {
            Self::Whole(bitmap) => bitmap.texel(x, y),
            Self::Parts(parts) => parts.texel(x, y),
        }
    }
}

/// The sharp copy used last: the asset version, its size and the pixels.
type LastSharp = Option<(u64, (u32, u32), Dense)>;

/// A sharp copy of `source` at `size`, for an image fill, which is sampled pixel by pixel. The last one
/// is at hand without a search.
pub(crate) fn sharp_copy(id: &str, source: &Arc<Bitmap>, size: (u32, u32)) -> Dense {
    thread_local! {
        static LAST: RefCell<LastSharp> = const { RefCell::new(None) };
    }
    let version = assets::layer_version(id);
    LAST.with_borrow_mut(|last| {
        if let Some((have, at, dense)) = last
            && (*have, *at) == (version, size)
        {
            return dense.clone();
        }
        let bytes = u64::from(size.0) * u64::from(size.1) * 4;
        let dense = if bytes > MAX_COPY_BYTES as u64 && size != (source.width, source.height) {
            let parts = Parts::new(source.clone(), version, size, None, Resampling::Sharp);
            Dense::Parts(Rc::new(parts))
        } else {
            let key = CopyKey {
                version,
                size,
                adjust: None,
                resampling: Resampling::Sharp,
                part: None,
            };
            Dense::Whole(copy_of(source, key).bitmap.clone())
        };
        *last = Some((version, size, dense.clone()));
        dense
    })
}

fn rgba(pixel: &[u8]) -> Rgba {
    Rgba {
        r: pixel[0],
        g: pixel[1],
        b: pixel[2],
        a: pixel[3],
    }
}

/// The Lanczos window with three lobes.
fn lanczos(x: f64) -> f64 {
    let sinc = |x: f64| {
        let angle = x * std::f64::consts::PI;
        if angle == 0.0 {
            1.0
        } else {
            angle.sin() / angle
        }
    };
    if x.abs() < 3.0 {
        sinc(x) * sinc(x / 3.0)
    } else {
        0.0
    }
}

/// Source pixels and weights of every output pixel along one axis. Smooth takes the covered span when
/// the image shrinks and the two neighbours when it grows; sharp takes the Lanczos window, widened by
/// how much the image shrinks; hard pixels take one. The weights of one pixel sum to 1.
fn taps(from: u32, to: u32, wanted: Range<u32>, resampling: Resampling) -> Vec<(u32, Vec<f32>)> {
    let step = f64::from(from) / f64::from(to);
    match resampling {
        Resampling::Smooth => {}
        Resampling::Pixels => {
            return wanted
                .map(|i| {
                    let nearest = ((f64::from(i) + 0.5) * step).floor() as u32;
                    (nearest.min(from - 1), vec![1.0])
                })
                .collect();
        }
        Resampling::Sharp => {
            let wide = step.max(1.0);
            return wanted
                .map(|i| {
                    let centre = (f64::from(i) + 0.5) * step - 0.5;
                    let first = ((centre - 3.0 * wide).floor() as i64 + 1).max(0) as u32;
                    let last = ((centre + 3.0 * wide).ceil() as i64 - 1).min(i64::from(from) - 1);
                    let weights: Vec<f64> = (first..=last as u32)
                        .map(|s| lanczos((f64::from(s) - centre) / wide))
                        .collect();
                    let sum: f64 = weights.iter().sum();
                    (first, weights.iter().map(|w| (w / sum) as f32).collect())
                })
                .collect();
        }
    }
    wanted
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
#[cfg(test)]
fn resample(source: &Bitmap, (width, height): (u32, u32), resampling: Resampling) -> Bitmap {
    resample_part(source, (width, height), (0..width, 0..height), resampling)
}

/// The columns and rows `wanted` of `source` at the size `width` x `height`.
fn resample_part(
    source: &Bitmap,
    (width, height): (u32, u32),
    wanted: (Range<u32>, Range<u32>),
    resampling: Resampling,
) -> Bitmap {
    // Only an output row made of two source rows asks, and a much smaller picture has none.
    let opaque = LazyCell::new(|| source.rgba.chunks_exact(4).all(|pixel| pixel[3] == 255));
    let columns = taps(source.width, width, wanted.0, resampling);
    let rows = taps(source.height, height, wanted.1, resampling);
    let width = columns.len();
    let stride = source.width as usize * 4;
    let across = |row: u32| {
        let line = &source.rgba[row as usize * stride..][..stride];
        reduce_row(line, &columns)
    };
    // Source rows already reduced; an output row needs only the few it covers.
    let mut ready: VecDeque<(u32, Vec<[f32; 4]>)> = VecDeque::new();
    let mut out = Vec::with_capacity(width * rows.len() * 4);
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
        let mut sum = vec![[0.0_f32; 4]; width];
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
        width: width as u32,
        height: rows.len() as u32,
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
    /// Too large to copy and to be sharp: copied part by part. An upright box says at which canvas
    /// pixel the first texel lies.
    Parts(Parts, Option<(i64, i64)>),
    Stripes([Rgba; 2]),
}

/// What an image layer shows inside its box.
pub(crate) struct LayerPicture {
    ink: Ink,
    origin: (f32, f32),
    size: (f32, f32),
    /// Sample one texel, without mixing.
    nearest: bool,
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
                let resampling = resampling();
                let place = (first_pixel(x), first_pixel(y));
                let (columns, rows) = if upright {
                    (first_pixel(x + w) - place.0, first_pixel(y + h) - place.1)
                } else {
                    // Smooth samples a turned layer straight from a picture it would only enlarge.
                    let fit = |edge: f32, texels: u32| {
                        let most = match resampling {
                            Resampling::Sharp => i64::from(u32::MAX),
                            _ => i64::from(texels).max(1),
                        };
                        (edge.round() as i64).clamp(1, most)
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
                let too_large = bytes > MAX_COPY_BYTES as u64 && !shared;
                if too_large
                    && resampling == Resampling::Sharp
                    && size != (bitmap.width, bitmap.height)
                {
                    let parts = Parts::new(bitmap, version, size, adjust, resampling);
                    Ink::Parts(parts, upright.then_some(place))
                } else if too_large {
                    Ink::Direct(bitmap, adjust)
                } else {
                    let copy = copy_of(
                        &bitmap,
                        CopyKey {
                            version,
                            size,
                            adjust,
                            resampling,
                            part: None,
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
            nearest: resampling() == Resampling::Pixels,
        })
    }

    /// Colour at the point `lx, ly` of the box, for the canvas pixel `px, py`.
    pub(crate) fn at(&self, (lx, ly): (f32, f32), (px, py): (u32, u32)) -> Rgba {
        let (u, v) = (
            (lx - self.origin.0) / self.size.0,
            (ly - self.origin.1) / self.size.1,
        );
        let sampled = |bitmap: &Bitmap| {
            let (x, y) = (u * bitmap.width as f32, v * bitmap.height as f32);
            let c = if self.nearest {
                bitmap.texel(x.floor() as i64, y.floor() as i64)
            } else {
                bitmap.sample_bilinear(x, y)
            };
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
            Ink::Parts(parts, place) => {
                let c = if let Some((x0, y0)) = place {
                    parts.texel(i64::from(px) - x0, i64::from(py) - y0)
                } else {
                    let (width, height) = parts.size;
                    parts.sample_bilinear(u * width as f32, v * height as f32)
                };
                let [r, g, b, a] = c.map(|c| c.round().clamp(0.0, 255.0) as u8);
                Rgba { r, g, b, a }
            }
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

    fn reds(picture: &Bitmap) -> Vec<u8> {
        picture.rgba.chunks_exact(4).map(|p| p[0]).collect()
    }

    #[test]
    fn hard_pixels_copy_the_nearest_texel() {
        let source = bitmap(2, 1, |x, _| [x as u8 * 200, 0, 0, 255]);
        assert_eq!(
            reds(&resample(&source, (6, 1), Resampling::Pixels)),
            [0, 0, 0, 200, 200, 200]
        );
        let stripes = bitmap(4, 1, |x, _| [x as u8 * 60, 0, 0, 255]);
        assert_eq!(
            reds(&resample(&stripes, (2, 1), Resampling::Pixels)),
            [60, 180]
        );
    }

    #[test]
    fn sharp_keeps_a_flat_color_and_steepens_an_edge() {
        let flat = bitmap(7, 5, |_, _| [90, 120, 30, 255]);
        for size in [(3, 2), (20, 11)] {
            let out = resample(&flat, size, Resampling::Sharp);
            assert!(
                out.rgba.chunks_exact(4).all(|p| p == [90, 120, 30, 255]),
                "{size:?}"
            );
        }
        let edge = bitmap(8, 1, |x, _| [if x < 4 { 50 } else { 200 }, 0, 0, 255]);
        let sharp = reds(&resample(&edge, (32, 1), Resampling::Sharp));
        let smooth = reds(&resample(&edge, (32, 1), Resampling::Smooth));
        let jump = |row: &[u8]| i16::from(row[16]) - i16::from(row[15]);
        assert!(jump(&sharp) > jump(&smooth), "{sharp:?} {smooth:?}");
        // The overshoot beside an edge is what makes it look sharp.
        assert!(sharp.iter().any(|&red| red > 205) && sharp.iter().any(|&red| red < 45));
    }

    #[test]
    fn the_resampling_holds_only_for_the_drawing_it_was_asked_for() {
        assert_eq!(resampling(), Resampling::Smooth);
        let inside = with_resampling(Resampling::Pixels, resampling);
        assert_eq!(inside, Resampling::Pixels);
        assert_eq!(resampling(), Resampling::Smooth);
    }

    #[test]
    fn shrinking_averages_every_covered_texel() {
        let source = bitmap(4, 2, |x, _| [if x % 2 == 0 { 0 } else { 200 }, 0, 0, 255]);
        let small = resample(&source, (2, 1), Resampling::Smooth);
        assert_eq!(small.rgba, [100, 0, 0, 255, 100, 0, 0, 255]);
        // 3 -> 2: each output pixel covers one texel and half of the middle one.
        let uneven = resample(
            &bitmap(3, 1, |x, _| [[0, 90, 180][x as usize], 0, 0, 255]),
            (2, 1),
            Resampling::Smooth,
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
        assert_eq!(
            resample(&source, (1, 1), Resampling::Smooth).rgba,
            [250, 10, 10, 128]
        );
    }

    #[test]
    fn growing_keeps_the_edges_and_blends_between() {
        let source = bitmap(2, 1, |x, _| [x as u8 * 200, 0, 0, 255]);
        let big = resample(&source, (4, 1), Resampling::Smooth);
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
        let opaque = resample(&source(255), (40, 31), Resampling::Smooth);
        let other = resample(&source(254), (40, 31), Resampling::Smooth);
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
    fn a_sharp_box_too_large_to_copy_has_the_pixels_of_the_copy() {
        let edge = |x: u32, y: u32| if x < 4 && y < 5 { 50 } else { 200 };
        let source = bitmap(8, 8, |x, y| [edge(x, y), 0, 0, 255]);
        assets::register_rgba("picture-sharp-huge", 8, 8, source.rgba.clone()).unwrap();
        // 3000 x 3000 px is 36 MB: more than one copy may have.
        let side = 3000;
        let whole = resample(&source, (side, side), Resampling::Sharp);
        let smooth = resample(&source, (side, side), Resampling::Smooth);
        let place = (0.0, 0.0, side as f32, side as f32);
        let picture = with_resampling(Resampling::Sharp, || {
            LayerPicture::of("picture-sharp-huge", None, place, true)
        })
        .unwrap();
        let mut differs = false;
        // Beside the edge and on both sides of the places where one part of the copy meets the next.
        for y in [0, 255, 256, 1700, 1875, 2999] {
            for x in 0..side {
                let at = (y * side + x) as usize * 4;
                let red = picture.at((x as f32 + 0.5, y as f32 + 0.5), (x, y)).r;
                assert_eq!(red, whole.rgba[at], "{x},{y}");
                differs |= red != smooth.rgba[at];
            }
        }
        assert!(differs);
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
                start_head: None,
                end_head: None,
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
