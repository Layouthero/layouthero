//! Play's decoded GIFs. The ordinary image registry always retains the still picture.
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::io::Cursor;
use std::sync::Arc;

use image::{AnimationDecoder, Frames, ImageDecoder, codecs::gif::GifDecoder};
use lh_core::gif::MAX_GIF_FRAMES;

use crate::assets::{self, Bitmap, LayerAsset, MAX_ASSET_BYTES, MAX_ASSET_EDGE};

type Selected = HashMap<String, (Arc<Bitmap>, u64)>;

thread_local! {
    static SELECTED: RefCell<Selected> = RefCell::new(HashMap::new());
}

pub(crate) fn selected(id: &str) -> Option<LayerAsset> {
    SELECTED.with_borrow(|frames| {
        let (bitmap, version) = frames.get(id)?;
        Some(LayerAsset {
            state: assets::AssetState::Ready(bitmap.clone()),
            version: *version,
            interrupted: None,
        })
    })
}

/// The selection is only visible during this synchronous draw, including if it unwinds.
pub fn with_frames<'a, T>(
    frames: impl IntoIterator<Item = (&'a str, &'a GifFrame)>,
    draw: impl FnOnce() -> T,
) -> T {
    struct Restore(Selected);
    impl Drop for Restore {
        fn drop(&mut self) {
            SELECTED.replace(std::mem::take(&mut self.0));
        }
    }
    let frames = frames
        .into_iter()
        .map(|(id, frame)| (id.to_owned(), (frame.bitmap.clone(), frame.version.0)));
    let _restore = Restore(SELECTED.replace(frames.collect()));
    draw()
}

struct Version(u64);

impl Drop for Version {
    fn drop(&mut self) {
        crate::picture::forget(self.0);
    }
}

#[derive(Clone)]
pub struct GifFrame {
    pub bitmap: Arc<Bitmap>,
    pub index: usize,
    /// The request reached malformed image data or the end of the stream before its target.
    pub ended: bool,
    version: Arc<Version>,
}

struct Source {
    bytes: Arc<[u8]>,
    frame_bytes: usize,
    end: Option<usize>,
}

struct Stream {
    frames: Frames<'static>,
    next: usize,
    bytes: usize,
}

/// One cache per Play renderer. A live decoder's composition canvas is included in the retained
/// byte count. The decoder uses scratch memory while producing each frame.
pub struct GifFrames {
    limit: usize,
    bytes: usize,
    sources: HashMap<String, Source>,
    streams: VecDeque<(String, Stream)>,
    frames: VecDeque<(String, GifFrame)>,
}

impl GifFrames {
    pub fn new(limit: usize) -> Self {
        Self {
            limit: limit.min(MAX_ASSET_BYTES),
            bytes: 0,
            sources: HashMap::new(),
            streams: VecDeque::new(),
            frames: VecDeque::new(),
        }
    }

    pub fn insert(&mut self, id: &str, bytes: &[u8]) -> bool {
        if self
            .sources
            .get(id)
            .is_some_and(|source| &*source.bytes == bytes)
        {
            return true;
        }
        let Ok(decoder) = GifDecoder::new(Cursor::new(bytes)) else {
            return false;
        };
        let (w, h) = decoder.dimensions();
        let size = u64::from(w) * u64::from(h) * 4;
        if w == 0 || h == 0 || w > MAX_ASSET_EDGE || h > MAX_ASSET_EDGE || size > self.limit as u64
        {
            return false;
        }
        if let Some(stream) = self.take_stream(id) {
            self.bytes -= stream.bytes;
        }
        self.frames.retain(|(asset, frame)| {
            if asset == id {
                self.bytes -= frame.bitmap.rgba.len();
                false
            } else {
                true
            }
        });
        self.sources.insert(
            id.to_owned(),
            Source {
                bytes: Arc::from(bytes),
                frame_bytes: size as usize,
                end: None,
            },
        );
        true
    }

    fn take_stream(&mut self, id: &str) -> Option<Stream> {
        let at = self.streams.iter().position(|(asset, _)| asset == id)?;
        self.streams.remove(at).map(|(_, stream)| stream)
    }

    fn make_room(&mut self, bytes: usize) {
        while self.bytes + bytes > self.limit || self.frames.len() >= 4096 {
            if let Some((_, frame)) = self.frames.pop_front() {
                self.bytes -= frame.bitmap.rgba.len();
            } else if let Some((_, stream)) = self.streams.pop_front() {
                self.bytes -= stream.bytes;
            } else {
                break;
            }
        }
    }

    pub fn frame(&mut self, id: &str, requested: usize) -> Option<GifFrame> {
        let source = self.sources.get(id)?;
        let target = requested.min(source.end.unwrap_or(MAX_GIF_FRAMES - 1));
        if let Some(cached) = self.cached(id, target) {
            let mut frame = cached.clone();
            frame.ended = target != requested;
            return Some(frame);
        }
        let size = source.frame_bytes;
        let bytes = source.bytes.clone();
        let mut stream = match self.take_stream(id) {
            Some(stream) if stream.next <= target => stream,
            old => {
                self.bytes -= old.map_or(0, |stream| stream.bytes);
                let mut decoder = GifDecoder::new(Cursor::new(bytes)).ok()?;
                // The logical canvas has already been checked. The decoder also bounds the
                // individual frame rectangles and its temporary RGBA buffers.
                let mut limits = image::Limits::default();
                limits.max_image_width = Some(MAX_ASSET_EDGE);
                limits.max_image_height = Some(MAX_ASSET_EDGE);
                limits.max_alloc = Some(3 * MAX_ASSET_BYTES as u64);
                decoder.set_limits(limits).ok()?;
                self.make_room(size);
                self.bytes += size;
                Stream {
                    frames: decoder.into_frames(),
                    next: 0,
                    bytes: size,
                }
            }
        };
        let mut last = None;
        while stream.next <= target {
            let Some(Ok(decoded)) = stream.frames.next() else {
                self.bytes -= stream.bytes;
                let next = stream.next;
                drop(stream);
                if next == 0 {
                    return None;
                }
                let index = next - 1;
                self.sources.get_mut(id)?.end = Some(index);
                let mut frame = last.or_else(|| self.frame(id, index))?;
                frame.ended = true;
                if self.cached(id, index).is_none() {
                    self.make_room(size);
                    self.bytes += size;
                    self.frames.push_back((id.to_owned(), frame.clone()));
                }
                return Some(frame);
            };
            let buffer = decoded.into_buffer();
            let frame = GifFrame {
                index: stream.next,
                bitmap: Arc::new(Bitmap {
                    width: buffer.width(),
                    height: buffer.height(),
                    rgba: buffer.into_raw(),
                }),
                ended: false,
                version: Arc::new(Version(assets::next_version())),
            };
            stream.next += 1;
            // Keep the displayed frame even if there is only room for one canvas.
            if size <= self.limit - stream.bytes {
                self.make_room(size);
                self.bytes += size;
                self.frames.push_back((id.to_owned(), frame.clone()));
            }
            last = Some(frame);
        }
        let mut frame = last?;
        frame.ended = target != requested;
        if size <= self.limit - stream.bytes {
            self.streams.push_back((id.to_owned(), stream));
        } else {
            self.bytes -= stream.bytes;
            drop(stream);
            self.make_room(size);
            self.bytes += size;
            self.frames.push_back((id.to_owned(), frame.clone()));
        }
        Some(frame)
    }

    pub fn cached(&self, id: &str, index: usize) -> Option<&GifFrame> {
        self.frames
            .iter()
            .find(|(asset, frame)| asset == id && frame.index == index)
            .map(|(_, frame)| frame)
    }

    #[cfg(test)]
    pub(crate) fn bytes_kept(&self) -> usize {
        self.bytes
    }

    #[cfg(test)]
    pub(crate) fn is_cached(&self, id: &str, index: usize) -> bool {
        self.frames
            .iter()
            .any(|(asset, frame)| asset == id && frame.index == index)
    }
}
