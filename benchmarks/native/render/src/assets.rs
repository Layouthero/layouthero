//! D06: decoded image assets for image fills.
//!
//! The host registers each project asset once, keyed by its `asset_ref` (the SHA-256 of the
//! stored bytes). Encoded PNG/JPEG bytes are decoded here with the workspace `image` crate; a
//! host may also hand over RGBA it decoded itself (for example a rasterised SVG). The painter
//! reads the registry, so the canvas and every export draw the same pixels.

use std::collections::HashMap;
use std::io::Cursor;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};

use image::ImageDecoder as _;

/// Largest accepted decoded edge, in pixels.
pub const MAX_ASSET_EDGE: u32 = 16_384;
/// Largest accepted decoded RGBA size, in bytes (256 MiB).
pub const MAX_ASSET_BYTES: usize = 256 * 1024 * 1024;

/// Pixels that can be read one at a time: a decoded picture, or one brought to another size part by part.
pub(crate) trait Texels {
    fn size(&self) -> (u32, u32);

    /// Texel colour with the coordinates clamped to the image edge.
    fn texel(&self, x: i64, y: i64) -> [f32; 4];

    /// Bilinear sample at continuous image coordinates (texel centres at `n + 0.5`).
    /// Colour is weighted by alpha so transparent texels do not bleed their RGB.
    fn sample_bilinear(&self, x: f32, y: f32) -> [f32; 4] {
        let fx = x - 0.5;
        let fy = y - 0.5;
        let x0 = fx.floor();
        let y0 = fy.floor();
        let tx = fx - x0;
        let ty = fy - y0;
        let (x0, y0) = (x0 as i64, y0 as i64);
        let taps = [
            (self.texel(x0, y0), (1.0 - tx) * (1.0 - ty)),
            (self.texel(x0 + 1, y0), tx * (1.0 - ty)),
            (self.texel(x0, y0 + 1), (1.0 - tx) * ty),
            (self.texel(x0 + 1, y0 + 1), tx * ty),
        ];
        let mut rgb = [0.0_f32; 3];
        let mut alpha = 0.0_f32;
        for (texel, weight) in taps {
            let a = texel[3] / 255.0 * weight;
            alpha += a;
            for c in 0..3 {
                rgb[c] += texel[c] * a;
            }
        }
        if alpha <= 0.0 {
            return [0.0, 0.0, 0.0, 0.0];
        }
        [
            rgb[0] / alpha,
            rgb[1] / alpha,
            rgb[2] / alpha,
            alpha * 255.0,
        ]
    }
}

impl Texels for Bitmap {
    fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    fn texel(&self, x: i64, y: i64) -> [f32; 4] {
        Bitmap::texel(self, x, y)
    }
}

/// Decoded straight-alpha RGBA, row-major.
#[derive(Debug, PartialEq, Eq)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

impl Bitmap {
    /// Build a bitmap, checking that `rgba` holds exactly `width * height * 4` bytes.
    pub fn new(width: u32, height: u32, rgba: Vec<u8>) -> Result<Self, String> {
        if width == 0 || height == 0 {
            return Err("image has no pixels".to_string());
        }
        if width > MAX_ASSET_EDGE || height > MAX_ASSET_EDGE {
            return Err(format!("image is larger than {MAX_ASSET_EDGE}px"));
        }
        let expected = (width as usize)
            .checked_mul(height as usize)
            .and_then(|n| n.checked_mul(4))
            .ok_or_else(|| "image size overflows".to_string())?;
        if expected > MAX_ASSET_BYTES {
            return Err("image is too large to decode".to_string());
        }
        if rgba.len() != expected {
            return Err(format!(
                "RGBA length {} does not match {width}x{height}",
                rgba.len()
            ));
        }
        Ok(Self {
            width,
            height,
            rgba,
        })
    }

    /// Texel colour with the coordinates clamped to the image edge.
    #[must_use]
    pub fn texel(&self, x: i64, y: i64) -> [f32; 4] {
        let x = x.clamp(0, i64::from(self.width) - 1) as usize;
        let y = y.clamp(0, i64::from(self.height) - 1) as usize;
        let i = (y * self.width as usize + x) * 4;
        [
            f32::from(self.rgba[i]),
            f32::from(self.rgba[i + 1]),
            f32::from(self.rgba[i + 2]),
            f32::from(self.rgba[i + 3]),
        ]
    }

    /// Bilinear sample at continuous image coordinates, as [`Texels::sample_bilinear`].
    #[must_use]
    pub fn sample_bilinear(&self, x: f32, y: f32) -> [f32; 4] {
        Texels::sample_bilinear(self, x, y)
    }
}

/// What the registry knows about one asset.
#[derive(Debug, Clone)]
pub enum AssetState {
    Ready(Arc<Bitmap>),
    /// Registered, but the bytes could not be decoded. Holds the reason.
    Undecodable(String),
}

/// Suffix of the id under which a host registers the copy of an asset that its image layers show:
/// an interactive canvas hands over a thumbnail and then pixels of about the size of the layer.
/// Image fills, and layers without such a copy, use the asset itself.
pub const LAYER_VIEW_SUFFIX: &str = "#view";
/// Suffix of the id under which a host registers the last picture that did decode. An image layer
/// shows it while its asset is damaged (D30).
pub const LAYER_LAST_GOOD_SUFFIX: &str = "#last";

/// An entry and the number of its registration.
type Registry = RwLock<HashMap<String, (AssetState, u64)>>;

fn registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(|| RwLock::new(HashMap::new()))
}

pub(crate) fn next_version() -> u64 {
    // 0 is the version of an asset that is not registered.
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

fn store(id: &str, state: AssetState) {
    let version = next_version();
    let old = registry()
        .write()
        .unwrap_or_else(|err| err.into_inner())
        .insert(id.to_string(), (state, version));
    if let Some((_, old)) = old {
        crate::picture::forget(old);
    }
}

/// Decode PNG/JPEG/GIF/WebP bytes into a bitmap without touching the registry. The picture is turned
/// as its EXIF orientation says, as a browser shows it.
pub fn decode_encoded(bytes: &[u8]) -> Result<Bitmap, String> {
    let mut reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|err| err.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_ASSET_EDGE);
    limits.max_image_height = Some(MAX_ASSET_EDGE);
    limits.max_alloc = Some(MAX_ASSET_BYTES as u64);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|err| err.to_string())?;
    let (width, height) = decoder.dimensions();
    if decoder.total_bytes() > MAX_ASSET_BYTES as u64 {
        return Err(format!("image of {width}x{height} is too large to decode"));
    }
    let orientation = decoder.orientation().map_err(|err| err.to_string())?;
    let mut decoded = image::DynamicImage::from_decoder(decoder).map_err(|err| err.to_string())?;
    decoded.apply_orientation(orientation);
    let rgba = decoded.to_rgba8();
    let (width, height) = rgba.dimensions();
    Bitmap::new(width, height, rgba.into_raw())
}

/// Decode `bytes` and register them as `id`. A failure is remembered as
/// [`AssetState::Undecodable`] so the painter shows the error state, and returned.
pub fn register_encoded(id: &str, bytes: &[u8]) -> Result<(u32, u32), String> {
    match decode_encoded(bytes) {
        Ok(bitmap) => {
            let size = (bitmap.width, bitmap.height);
            store(id, AssetState::Ready(Arc::new(bitmap)));
            Ok(size)
        }
        Err(reason) => {
            store(id, AssetState::Undecodable(reason.clone()));
            Err(reason)
        }
    }
}

/// Register RGBA decoded by the host.
pub fn register_rgba(
    id: &str,
    width: u32,
    height: u32,
    rgba: Vec<u8>,
) -> Result<(u32, u32), String> {
    match Bitmap::new(width, height, rgba) {
        Ok(bitmap) => {
            store(id, AssetState::Ready(Arc::new(bitmap)));
            Ok((width, height))
        }
        Err(reason) => {
            store(id, AssetState::Undecodable(reason.clone()));
            Err(reason)
        }
    }
}

/// Registry entry for `id`; `None` when the host never registered it (missing asset).
#[must_use]
pub fn lookup(id: &str) -> Option<AssetState> {
    if let Some(frame) = crate::gif_motion::selected(id) {
        return Some(frame.state);
    }
    registry()
        .read()
        .unwrap_or_else(|err| err.into_inner())
        .get(id)
        .map(|(state, _)| state.clone())
}

/// What an image layer shows.
#[derive(Debug, Clone)]
pub struct LayerAsset {
    pub state: AssetState,
    /// Changes whenever the pixels may have changed.
    pub version: u64,
    /// Why the asset could not be decoded, when `state` is the last picture that did.
    pub interrupted: Option<String>,
}

/// What an image layer of asset `id` shows: the copy registered for layers ([`LAYER_VIEW_SUFFIX`]),
/// else the asset, and for a damaged one its last good picture ([`LAYER_LAST_GOOD_SUFFIX`]) if there
/// is one. `None` when nothing is registered.
#[must_use]
pub fn lookup_layer(id: &str) -> Option<LayerAsset> {
    if let Some(frame) = crate::gif_motion::selected(id) {
        return Some(frame);
    }
    let map = registry().read().unwrap_or_else(|err| err.into_inner());
    let (state, version) = map
        .get(&format!("{id}{LAYER_VIEW_SUFFIX}"))
        .or_else(|| map.get(id))?;
    if let AssetState::Undecodable(reason) = state
        && let Some((AssetState::Ready(last), version)) =
            map.get(&format!("{id}{LAYER_LAST_GOOD_SUFFIX}"))
    {
        return Some(LayerAsset {
            state: AssetState::Ready(last.clone()),
            version: *version,
            interrupted: Some(reason.clone()),
        });
    }
    Some(LayerAsset {
        state: state.clone(),
        version: *version,
        interrupted: None,
    })
}

/// Version of what [`lookup_layer`] finds; 0 when there is nothing.
#[must_use]
pub fn layer_version(id: &str) -> u64 {
    lookup_layer(id).map_or(0, |asset| asset.version)
}

/// Forget one asset.
pub fn remove(id: &str) {
    let old = registry()
        .write()
        .unwrap_or_else(|err| err.into_inner())
        .remove(id);
    if let Some((_, version)) = old {
        crate::picture::forget(version);
    }
}

/// Forget every asset.
pub fn clear() {
    let old = std::mem::take(&mut *registry().write().unwrap_or_else(|err| err.into_inner()));
    for (_, version) in old.into_values() {
        crate::picture::forget(version);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 16 x 8 JPEG, left half black, with the given EXIF orientation.
    fn turned_jpeg(orientation: u8) -> Vec<u8> {
        let picture = image::GrayImage::from_fn(16, 8, |x, _| image::Luma([u8::from(x > 7) * 255]));
        let mut plain = Vec::new();
        picture
            .write_to(&mut Cursor::new(&mut plain), image::ImageFormat::Jpeg)
            .unwrap();
        // Big-endian TIFF with one entry: tag 0x0112, type SHORT, one value.
        let mut exif = b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0".to_vec();
        exif.extend([orientation, 0, 0, 0, 0, 0, 0]);
        let mut out = plain[..2].to_vec();
        out.extend([0xff, 0xe1, 0, exif.len() as u8 + 2]);
        out.extend(exif);
        out.extend(&plain[2..]);
        out
    }

    /// A GIF whose first frame is smaller than the logical screen, at an offset, and a second frame
    /// that must not be drawn.
    fn small_first_frame_gif() -> Vec<u8> {
        use gif::{Encoder, Frame, Repeat};
        let mut out = Vec::new();
        let mut encoder =
            Encoder::new(&mut out, 4, 3, &[0, 0, 0, 255, 255, 255, 255, 0, 0]).unwrap();
        encoder.set_repeat(Repeat::Finite(1)).unwrap();
        let first = Frame {
            delay: 10,
            left: 1,
            top: 1,
            width: 2,
            height: 1,
            buffer: std::borrow::Cow::Borrowed(&[2, 2]),
            ..Default::default()
        };
        encoder.write_frame(&first).unwrap();
        let second = Frame {
            delay: 10,
            width: 4,
            height: 3,
            buffer: std::borrow::Cow::Borrowed(&[0; 12]),
            ..Default::default()
        };
        encoder.write_frame(&second).unwrap();
        drop(encoder);
        out
    }

    #[test]
    fn a_gif_draws_its_first_frame_on_the_logical_screen() {
        let decoded = decode_encoded(&small_first_frame_gif()).unwrap();
        assert_eq!((decoded.width, decoded.height), (4, 3));
        let [r, g, b, a] = decoded.texel(1, 1);
        assert!(
            r > 200.0 && g < 50.0 && b < 50.0 && a > 200.0,
            "{r} {g} {b} {a}"
        );
        let [r, g, b, a] = decoded.texel(0, 0);
        assert!(
            a < 50.0 || (r < 50.0 && g < 50.0 && b < 50.0),
            "{r} {g} {b} {a}"
        );
    }

    #[test]
    fn gif_playback_composes_and_evicts_frames_and_keeps_stills_isolated() {
        use crate::gif_motion::{GifFrames, with_frames};
        use gif::{DisposalMethod, Encoder, Frame};
        use std::borrow::Cow;

        let mut bytes = vec![];
        {
            let mut encoder = Encoder::new(&mut bytes, 3, 1, &[255, 0, 0, 0, 255, 0]).unwrap();
            for (left, indices, dispose, local) in [
                (0, &[0, 0, 0][..], DisposalMethod::Any, false),
                (1, &[0, 1], DisposalMethod::Keep, true),
                (0, &[1, 0], DisposalMethod::Background, false),
                (2, &[1], DisposalMethod::Previous, false),
                (0, &[0], DisposalMethod::Keep, false),
            ] {
                encoder
                    .write_frame(&Frame {
                        left,
                        width: indices.len() as u16,
                        height: 1,
                        dispose,
                        transparent: (left == 1).then_some(0),
                        palette: local.then(|| vec![0, 0, 0, 0, 0, 255]),
                        buffer: Cow::Borrowed(indices),
                        ..Frame::default()
                    })
                    .unwrap();
            }
        }
        let id = "gif-playback-composition";
        register_encoded(id, &bytes).unwrap();
        let mut frames = GifFrames::new(36);
        assert!(frames.insert(id, &bytes));
        assert!(!GifFrames::new(11).insert(id, &bytes));
        let red = [255, 0, 0, 255];
        let green = [0, 255, 0, 255];
        let blue = [0, 0, 255, 255];
        let clear = [0; 4];
        for (index, pixels) in [
            [red, red, red],
            [red, red, blue],
            [green, red, blue],
            [clear, clear, green],
            [red, clear, blue],
        ]
        .into_iter()
        .enumerate()
        {
            let frame = frames.frame(id, index).unwrap();
            assert_eq!(frame.index, index);
            assert_eq!(frame.bitmap.rgba, pixels.concat());
            with_frames([(id, &frame)], || {
                assert!(
                    matches!(lookup(id), Some(AssetState::Ready(bitmap)) if bitmap.rgba == pixels.concat())
                );
                assert!(
                    matches!(lookup_layer(id), Some(LayerAsset { state: AssetState::Ready(bitmap), .. }) if bitmap.rgba == pixels.concat())
                );
            });
            assert!(
                matches!(lookup(id), Some(AssetState::Ready(bitmap)) if bitmap.rgba == [red; 3].concat())
            );
            assert!(frames.bytes_kept() <= 36);
        }
        assert!(!frames.is_cached(id, 0));
        assert_eq!(
            frames.frame(id, 1).unwrap().bitmap.rgba,
            [red, red, blue].concat()
        );

        let mut damaged = bytes;
        damaged.truncate(damaged.len() - 3);
        assert!(frames.insert(id, &damaged));
        let last = frames.frame(id, 4).unwrap();
        assert_eq!(last.index, 3);
        assert!(last.ended);
        assert_eq!(last.bitmap.rgba, [clear, clear, green].concat());
        remove(id);
    }

    #[test]
    fn a_photo_is_turned_as_its_exif_orientation_says() {
        let upright = decode_encoded(&turned_jpeg(1)).unwrap();
        assert_eq!((upright.width, upright.height), (16, 8));
        // 6: turn a quarter clockwise to show it, so the dark left half is on top.
        let turned = decode_encoded(&turned_jpeg(6)).unwrap();
        assert_eq!((turned.width, turned.height), (8, 16));
        assert!(turned.texel(4, 2)[0] < 50.0 && turned.texel(4, 13)[0] > 200.0);
    }
}
