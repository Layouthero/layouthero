//! Single-threaded WASM host. One session lives in the module; `lh_dispose`
//! drops it. Pointers are byte offsets into the exported `memory`.

use std::cell::RefCell;
use std::collections::BTreeMap;

use crate::projection::{
    NodeChange, ProjectionProfile, ProjectionSession, RenderRegion, parse_resampling,
};
use lh_render::assets::MAX_ASSET_BYTES;
use lh_render::gif_motion::GifFrames;
use lh_render::{Resampling, with_resampling};
use serde::Deserialize;
use serde_json::Value;
use std::alloc::{Layout, alloc, dealloc};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

fn session() -> &'static Mutex<Option<ProjectionSession>> {
    static SESSION: Mutex<Option<ProjectionSession>> = Mutex::new(None);
    &SESSION
}

#[derive(Deserialize)]
struct RegionRequest {
    x: f32,
    y: f32,
    /// Size of the raster in pixels.
    width: f32,
    height: f32,
    /// Raster pixels per CSS px of the page; 1 when absent.
    #[serde(default)]
    scale: Option<f32>,
}

impl RegionRequest {
    fn region(&self) -> Result<RenderRegion, crate::AdapterError> {
        match self.scale {
            None => RenderRegion::new(self.x, self.y, self.width, self.height),
            Some(scale) => RenderRegion::scaled(self.x, self.y, self.width, self.height, scale),
        }
    }
}

#[derive(Deserialize)]
struct OpenRequest {
    document: Value,
    width: f32,
    height: f32,
    #[serde(default)]
    profile: Option<String>,
    /// Optional window of the world to rasterize; `width`/`height` stay the layout viewport (D05).
    #[serde(default)]
    region: Option<RegionRequest>,
}

struct ProjectArgs<'a> {
    json: &'a str,
    width: f32,
    height: f32,
    profile: ProjectionProfile,
    raster: bool,
    reuse: bool,
    full_effects: bool,
    resampling: Resampling,
    region: Option<RenderRegion>,
}
type OpenArgs = (String, f32, f32, ProjectionProfile, Option<RenderRegion>);

/// PF25 test-only marker: number of extra raster passes this build adds. The export exists only
/// in a `perf-slowdown` build, so a test can prove the production wasm is not slowed.
#[cfg(feature = "perf-slowdown")]
#[unsafe(no_mangle)]
pub extern "C" fn lh_perf_slowdown_passes() -> u32 {
    crate::projection::PERF_SLOWDOWN_EXTRA_PASSES
}

/// Allocate `len` bytes. The host frees them with `lh_dealloc`.
///
/// # Safety
/// `len` must fit the host's address space. A zero length returns null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_alloc(len: u32) -> *mut u8 {
    let Some(layout) = byte_layout(len) else {
        return std::ptr::null_mut();
    };
    unsafe { alloc(layout) }
}

/// Free a buffer from `lh_alloc` or from an out-pointer written by `lh_open` / `lh_hit`.
///
/// # Safety
/// `ptr` and `len` must come from this module and must not be freed twice.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_dealloc(ptr: *mut u8, len: u32) {
    if ptr.is_null() {
        return;
    }
    let Some(layout) = byte_layout(len) else {
        return;
    };
    unsafe { dealloc(ptr, layout) }
}

fn byte_layout(len: u32) -> Option<Layout> {
    if len == 0 {
        return None;
    }
    Layout::from_size_align(len as usize, 1).ok()
}

/// Replace the session with a projection of the JSON request
/// `{ "document", "width", "height" }`.
///
/// On return, `*out_ptr` / `*out_len` describe a JSON buffer. Status `0` is
/// `{"ok":true,...}`. Status `1` is `{"ok":false,"error":...}` and no session
/// is kept.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must
/// be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_open(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = unsafe { read_open(in_ptr, in_len) };
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    if let Some(mut previous) = guard.take() {
        previous.dispose();
    }
    match parsed.and_then(|(json, width, height, profile, region)| {
        ProjectionSession::open_region(&json, width, height, profile, region)
    }) {
        Ok(opened) => {
            let json = match opened.scene_json() {
                Ok(json) => json,
                Err(err) => {
                    unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
                    return 1;
                }
            };
            *guard = Some(opened);
            unsafe { write_out(out_ptr, out_len, &json) };
            0
        }
        Err(err) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
            1
        }
    }
}

/// The page of a document as shapes, for a vector file: see [`crate::vector_json`] for the input
/// and the output. The live session is not touched. Status `1` is `{"ok":false,"error":...}`.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must
/// be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_vector(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let request = if in_ptr.is_null() {
        Err(crate::AdapterError::Document("empty request".to_string()))
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        std::str::from_utf8(bytes).map_err(|err| crate::AdapterError::Document(err.to_string()))
    };
    let (status, json) = match request.and_then(crate::vector_json) {
        Ok(json) => (0, json),
        Err(err) => (1, error_json(&err.to_string())),
    };
    unsafe { write_out(out_ptr, out_len, &json) };
    status
}

#[derive(Deserialize)]
struct ProjectRequest<'a> {
    /// The text of the document as it came: it is read once, where it is parsed.
    #[serde(borrow)]
    document: &'a serde_json::value::RawValue,
    width: f32,
    height: f32,
    #[serde(default)]
    profile: Option<String>,
    #[serde(default)]
    raster: Option<bool>,
    /// `true` when the live session shows an earlier state of the same document (PF04): its pixels
    /// are kept where nothing changed.
    #[serde(default)]
    reuse: Option<bool>,
    /// `true` when the pixels go to a file: see [`ProjectionSession::with_full_effects`].
    #[serde(default, rename = "fullEffects")]
    full_effects: Option<bool>,
    /// How images are resampled in a picture for a file: `sharp` or `pixels`; absent is smooth.
    #[serde(default)]
    resampling: Option<String>,
    /// Optional window of the world to rasterize (D05); see [`OpenRequest::region`].
    #[serde(default)]
    region: Option<RegionRequest>,
}

/// The open frame was drawn with another resampling than the canvas uses; its pixels are not kept.
static RESAMPLED: AtomicBool = AtomicBool::new(false);

fn parse_profile(raw: Option<&str>) -> Result<ProjectionProfile, crate::AdapterError> {
    match raw {
        None | Some("rectangles") => Ok(ProjectionProfile::Rectangles),
        Some("shapes") => Ok(ProjectionProfile::Shapes),
        Some(other) => Err(crate::AdapterError::Document(format!(
            "unknown projection profile {other}"
        ))),
    }
}

/// Memory offset and length of the session-owned RGBA buffer, or `(0, 0)` when
/// the session has not been rasterized. The buffer stays owned by the session;
/// the host must not free it and must re-read it after any memory growth (PF05).
fn rgba_ptr_len(session: &ProjectionSession) -> (u32, u32) {
    match session.rgba() {
        Ok(buf) if !buf.is_empty() => (buf.as_ptr() as usize as u32, buf.len() as u32),
        _ => (0, 0),
    }
}

fn frame_response(session: &ProjectionSession) -> Result<String, crate::AdapterError> {
    let (ptr, len) = rgba_ptr_len(session);
    session.frame_json_with_buffer(ptr, len)
}

/// Interaction-path projection (PF04/PF05). Replaces the session with a
/// projection of `{ "document", "width", "height", "profile"?, "raster"?, "reuse"?, "fullEffects"?, "region"? }`.
/// The response is metadata JSON plus `rgbaPtr`/`rgbaLen` describing the
/// session-owned pixel buffer; no base64 and no PNG are produced. With
/// `"raster": false` the display list is built but `rgbaLen` is 0 until
/// [`lh_raster`] runs, letting a host time layout and raster separately. With
/// `"reuse": true` the pixels of unchanged layers are kept; the picture is the same. With
/// `"fullEffects": true` no costly effect is left out, as for a file.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must
/// be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_project(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = unsafe { read_project(in_ptr, in_len) };
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    let mut previous = guard.take();
    match parsed.and_then(|args| {
        let ProjectArgs {
            json,
            width,
            height,
            profile,
            raster,
            reuse,
            full_effects,
            resampling,
            region,
        } = args;
        let resampled = resampling != Resampling::Smooth;
        let kept = reuse && !full_effects && !resampled && !RESAMPLED.load(Ordering::Relaxed);
        RESAMPLED.store(resampled, Ordering::Relaxed);
        with_resampling(resampling, || match previous.take() {
            Some(shown) if kept => shown.reopen(json, width, height, profile, raster, region),
            other => {
                // The old picture goes before the new one is made: both may not fit.
                drop(other);
                if !full_effects {
                    return ProjectionSession::open_frame_region(
                        json, width, height, profile, raster, region,
                    );
                }
                let mut opened = ProjectionSession::open_frame_region(
                    json, width, height, profile, false, region,
                )?
                .with_full_effects();
                if raster {
                    opened.rasterize_pending();
                }
                Ok(opened)
            }
        })
    }) {
        Ok(opened) => {
            let json = match frame_response(&opened) {
                Ok(json) => json,
                Err(err) => {
                    unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
                    return 1;
                }
            };
            *guard = Some(opened);
            unsafe { write_out(out_ptr, out_len, &json) };
            0
        }
        Err(err) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
            1
        }
    }
}

/// Rasterize the live session's pending display list into its owned RGBA
/// buffer (PF04/PF05). Returns metadata JSON plus `rgbaPtr`/`rgbaLen`.
///
/// # Safety
/// `out_ptr` and `out_len` must be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_raster(out_ptr: *mut u32, out_len: *mut u32) -> i32 {
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    let Some(opened) = guard.as_mut() else {
        unsafe { write_out(out_ptr, out_len, &error_json("session disposed")) };
        return 1;
    };
    opened.rasterize_pending();
    match frame_response(opened) {
        Ok(json) => {
            unsafe { write_out(out_ptr, out_len, &json) };
            0
        }
        Err(err) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
            1
        }
    }
}

/// Draw another part of the page, or the same one at another scale, from the live session: the input
/// is a region `{ "x", "y", "width", "height", "scale"? }` as in [`lh_project`]. The document, its
/// layout and the scene stay, so the response is only `{"ok":true,"width","height","rgbaPtr",
/// "rgbaLen"}`. On an error the session keeps what it showed.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must
/// be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_region(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let request = if in_ptr.is_null() {
        Err("empty request".to_string())
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        serde_json::from_slice::<RegionRequest>(bytes).map_err(|err| err.to_string())
    };
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    let shown = request.and_then(|request| {
        let opened = guard.as_mut().ok_or("session disposed")?;
        let region = request.region().map_err(|err| err.to_string())?;
        opened.set_region(region).map_err(|err| err.to_string())?;
        opened.rasterize_pending();
        let (ptr, len) = rgba_ptr_len(opened);
        Ok(serde_json::json!({
            "ok": true,
            "width": region.width,
            "height": region.height,
            "rgbaPtr": ptr,
            "rgbaLen": len,
        }))
    });
    let (status, json) = match shown {
        Ok(json) => (0, json.to_string()),
        Err(message) => (1, error_json(&message)),
    };
    unsafe { write_out(out_ptr, out_len, &json) };
    status
}

struct Motion {
    frames: GifFrames,
    projections: BTreeMap<u32, ProjectionSession>,
    pixels: Vec<u8>,
}

impl Default for Motion {
    fn default() -> Self {
        Self {
            frames: GifFrames::new(MAX_ASSET_BYTES),
            projections: BTreeMap::new(),
            pixels: Vec::new(),
        }
    }
}

thread_local! {
    static MOTION: RefCell<Motion> = RefCell::new(Motion::default());
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum MotionRequest {
    Keep {
        id: u32,
    },
    Release {
        id: u32,
    },
    Draw {
        id: u32,
        region: RegionRequest,
        frames: BTreeMap<String, usize>,
    },
}

fn motion(request: MotionRequest) -> Result<Value, String> {
    MOTION.with_borrow_mut(|motion| match request {
        MotionRequest::Keep { id } => {
            let opened = session()
                .lock()
                .unwrap_or_else(|err| err.into_inner())
                .take()
                .ok_or("session disposed")?;
            let (bounds, halo) = opened.motion_bounds();
            motion.projections.insert(id, opened);
            Ok(serde_json::json!({ "ok": true, "bounds": bounds, "halo": halo }))
        }
        MotionRequest::Release { id } => {
            motion.projections.remove(&id);
            if motion.projections.is_empty() {
                motion.pixels = Vec::new();
            }
            Ok(serde_json::json!({ "ok": true }))
        }
        MotionRequest::Draw { id, region, frames } => {
            let projection = motion
                .projections
                .get_mut(&id)
                .ok_or("motion projection disposed")?;
            let region = region.region().map_err(|err| err.to_string())?;
            // Finish decoding before borrowing the selected frames. An oversized combination
            // may evict one another; the evicted picture uses its still in that drawing.
            let mut ended = BTreeMap::new();
            let chosen = frames
                .into_iter()
                .filter_map(|(id, index)| {
                    let frame = motion.frames.frame(&id, index)?;
                    if frame.ended {
                        ended.insert(id.clone(), frame.index);
                    }
                    Some((id, frame.index))
                })
                .collect::<Vec<_>>();
            let frames = chosen
                .into_iter()
                .filter_map(|(id, index)| {
                    let frame = motion.frames.cached(&id, index)?.clone();
                    Some((id, frame))
                })
                .collect::<Vec<_>>();
            motion.pixels = projection.draw_motion_region(region, &frames);
            Ok(serde_json::json!({
                "ok": true, "ended": ended, "width": region.width, "height": region.height,
                "rgbaPtr": motion.pixels.as_ptr() as usize as u32, "rgbaLen": motion.pixels.len(),
            }))
        }
    })
}

/// Play-only operations for projections and their GIF frame selections.
///
/// # Safety
/// Same pointer requirements as [`lh_region`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_motion(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let result = if in_ptr.is_null() {
        Err("empty request".to_owned())
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        serde_json::from_slice(bytes)
            .map_err(|err| err.to_string())
            .and_then(motion)
    };
    let (status, json) = match result {
        Ok(value) => (0, value.to_string()),
        Err(message) => (1, error_json(&message)),
    };
    unsafe { write_out(out_ptr, out_len, &json) };
    status
}

#[derive(Deserialize)]
struct PatchRequest {
    #[serde(rename = "baseRevision")]
    base_revision: u64,
    revision: u64,
    width: f32,
    height: f32,
    #[serde(default)]
    profile: Option<String>,
    /// `false` leaves the pixels to [`lh_raster`], as for [`lh_project`].
    #[serde(default)]
    raster: Option<bool>,
    /// The frame of a gesture: layers that were only moved are shifted instead of laid out again,
    /// and the answer then holds only their boxes (`movedOnly`).
    #[serde(default)]
    live: Option<bool>,
    #[serde(default)]
    changes: Vec<NodeChange>,
}

/// Incremental revision + field diff upload (PF06). Applies
/// `{ "baseRevision", "revision", "width", "height", "profile"?, "raster"?, "live"?, "changes" }`
/// to the retained document instead of re-sending the full document. A missing
/// or mismatched base revision is rejected so the host falls back to a full
/// sync; the live session keeps its last correct content on rejection.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must
/// be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_patch(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = unsafe { read_patch(in_ptr, in_len) };
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    let Some(opened) = guard.as_mut() else {
        unsafe { write_out(out_ptr, out_len, &error_json("session disposed")) };
        return 1;
    };
    let result = parsed.and_then(|request| {
        let profile = parse_profile(request.profile.as_deref())?;
        let (base, revision) = (request.base_revision, request.revision);
        let (width, height) = (request.width, request.height);
        let changes = &request.changes;
        let moved = (request.live == Some(true))
            .then(|| opened.move_layers(base, revision, width, height, profile, changes))
            .flatten();
        if moved.is_none() {
            opened.patch_layout(base, revision, width, height, profile, changes)?;
        }
        if request.raster != Some(false) {
            opened.rasterize_pending();
        }
        Ok(moved)
    });
    let answer = |opened: &ProjectionSession, moved: Option<Vec<usize>>| match moved {
        Some(moved) => {
            let (ptr, len) = rgba_ptr_len(opened);
            opened.moved_json(&moved, ptr, len)
        }
        None => frame_response(opened),
    };
    match result {
        Ok(moved) => match answer(opened, moved) {
            Ok(json) => {
                unsafe { write_out(out_ptr, out_len, &json) };
                0
            }
            Err(err) => {
                unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
                1
            }
        },
        Err(err) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
            1
        }
    }
}

/// Hit-test the live session. `x_bits` and `y_bits` are `f32` bit patterns.
///
/// # Safety
/// `out_ptr` and `out_len` must be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_hit(
    x_bits: u32,
    y_bits: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let guard = session().lock().unwrap_or_else(|err| err.into_inner());
    let Some(opened) = guard.as_ref() else {
        unsafe { write_out(out_ptr, out_len, &error_json("session disposed")) };
        return 1;
    };
    match opened.hit_test(f32::from_bits(x_bits), f32::from_bits(y_bits)) {
        Ok(id) => {
            let json = serde_json::json!({
                "ok": true,
                "id": id.as_ref().map(lh_core::Id::as_str),
            });
            unsafe { write_out(out_ptr, out_len, &json.to_string()) };
            0
        }
        Err(err) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&err.to_string())) };
            1
        }
    }
}

#[derive(Deserialize)]
struct BidiRequest {
    text: String,
    #[serde(default)]
    direction: lh_text::TextDirection,
}

/// Resolve bidi embedding levels for caret movement (ED35). `in_ptr` holds JSON
/// `{ "text", "direction": "auto"|"ltr"|"rtl" }`. Status `0` is
/// `{"ok":true,"base_level","levels":[..]}` with one level per UTF-16 unit; status `1`
/// is `{"ok":false,"error"}`. Needs no session.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must be writable
/// and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_bidi(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = if in_ptr.is_null() {
        Err("empty request".to_string())
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        serde_json::from_slice::<BidiRequest>(bytes).map_err(|err| err.to_string())
    };
    match parsed {
        Ok(request) => {
            let resolved = lh_text::bidi_levels(&request.text, request.direction);
            let json = serde_json::json!({
                "ok": true,
                "base_level": resolved.base_level,
                "levels": resolved.levels,
            });
            unsafe { write_out(out_ptr, out_len, &json.to_string()) };
            0
        }
        Err(message) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&message)) };
            1
        }
    }
}

/// List the bundled faces `text_composition.fallback_font_id` accepts (ED35). Status `0` is
/// `{"ok":true,"fonts":[{"id","name"}]}`. Needs no session and no input.
///
/// # Safety
/// `out_ptr` and `out_len` must be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_fallback_fonts(out_ptr: *mut u32, out_len: *mut u32) -> i32 {
    let fonts: Vec<Value> = lh_text::bundled_fallback_faces()
        .into_iter()
        .map(|(id, name)| serde_json::json!({ "id": id, "name": name }))
        .collect();
    let json = serde_json::json!({ "ok": true, "fonts": fonts });
    unsafe { write_out(out_ptr, out_len, &json.to_string()) };
    0
}

/// Where the bytes of a bundled face lie in the memory of the engine, so the text editor of the app can
/// show the same letters as the canvas. Faces follow the chain of the primary face, 0 is the primary one,
/// then come the heavier faces of Inter: medium, semibold, bold.
/// The bytes belong to the module: copy them, never `lh_dealloc` them. Status `1` means no such face.
///
/// # Safety
/// `out_ptr` and `out_len` must be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_font_bytes(index: u32, out_ptr: *mut u32, out_len: *mut u32) -> i32 {
    let faces = lh_text::bundled_faces();
    let Some((_, bytes)) = faces.get(index as usize) else {
        return 1;
    };
    unsafe {
        *out_ptr = bytes.as_ptr() as usize as u32;
        *out_len = bytes.len() as u32;
    }
    0
}

unsafe fn read_asset_id(id_ptr: *const u8, id_len: u32) -> Result<String, String> {
    if id_ptr.is_null() || id_len == 0 {
        return Err("asset id is empty".to_string());
    }
    let bytes = unsafe { std::slice::from_raw_parts(id_ptr, id_len as usize) };
    std::str::from_utf8(bytes)
        .map(str::to_string)
        .map_err(|err| err.to_string())
}

unsafe fn finish_asset(
    result: Result<(u32, u32), String>,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    match result {
        Ok((width, height)) => {
            let json = serde_json::json!({ "ok": true, "width": width, "height": height });
            unsafe { write_out(out_ptr, out_len, &json.to_string()) };
            0
        }
        Err(message) => {
            unsafe { write_out(out_ptr, out_len, &error_json(&message)) };
            1
        }
    }
}

/// Register an asset of a project, keyed by its SHA-256: an encoded image (PNG, JPEG, GIF or WebP)
/// for image fills (D06), or a TTF or OTF file of `document.fonts`, which answers with no size.
/// An image is decoded once here. Status `0` is `{"ok":true,"width","height"}`;
/// status `1` is `{"ok":false,"error"}` and the asset is remembered as undecodable, so the
/// canvas paints the error placeholder. Registered assets survive `lh_open`/`lh_project`.
///
/// # Safety
/// `id_ptr`/`data_ptr` must address `id_len`/`data_len` readable bytes. `out_ptr` and `out_len`
/// must be writable and 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_asset_put(
    id_ptr: *const u8,
    id_len: u32,
    data_ptr: *const u8,
    data_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let result = unsafe { read_asset_id(id_ptr, id_len) }.and_then(|id| {
        if data_ptr.is_null() || data_len == 0 {
            return Err("asset bytes are empty".to_string());
        }
        let data = unsafe { std::slice::from_raw_parts(data_ptr, data_len as usize) };
        register_asset(&id, data)
    });
    unsafe { finish_asset(result, out_ptr, out_len) }
}

/// An asset of a project: a font file goes to the engine's fonts (no size), everything else is an image.
/// The emoji font of the app comes under `emoji:` and the SHA-256 of its bytes, a Japanese or Korean
/// font under `cjk:<language>:<weight>:<SHA-256>`.
pub(crate) fn register_asset(id: &str, data: &[u8]) -> Result<(u32, u32), String> {
    if let Some(id) = id.strip_prefix("motion:") {
        return MOTION.with_borrow_mut(|motion| {
            motion
                .frames
                .insert(id, data)
                .then_some((0, 0))
                .ok_or_else(|| "GIF cannot be animated".to_owned())
        });
    }
    if id.starts_with("emoji:") {
        return lh_text::register_emoji_font(data)
            .map(|()| (0, 0))
            .map_err(|err| err.to_string());
    }
    if let Some(name) = id.strip_prefix("cjk:") {
        let mut parts = name.split(':');
        let language = parts.next().and_then(lh_core::TextLanguage::from_tag);
        let weight = parts.next().and_then(|weight| weight.parse().ok());
        let (Some(language), Some(weight)) = (language, weight) else {
            return Err(format!("not a CJK font asset: {id}"));
        };
        return lh_text::register_cjk_font(language, weight, data)
            .map(|()| (0, 0))
            .map_err(|err| err.to_string());
    }
    if lh_text::looks_like_font(data) {
        return lh_text::register_project_font(id, data)
            .map(|()| (0, 0))
            .map_err(|err| err.to_string());
    }
    lh_render::assets::register_encoded(id, data)
}

/// Register host-decoded straight-alpha RGBA (for example a rasterised SVG), `width * height * 4`
/// bytes, keyed by `asset_ref`. Same status codes as [`lh_asset_put`].
///
/// # Safety
/// Same as [`lh_asset_put`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_asset_put_rgba(
    id_ptr: *const u8,
    id_len: u32,
    width: u32,
    height: u32,
    data_ptr: *const u8,
    data_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let result = unsafe { read_asset_id(id_ptr, id_len) }.and_then(|id| {
        if data_ptr.is_null() || data_len == 0 {
            return Err("asset pixels are empty".to_string());
        }
        let data = unsafe { std::slice::from_raw_parts(data_ptr, data_len as usize) };
        lh_render::assets::register_rgba(&id, width, height, data.to_vec())
    });
    unsafe { finish_asset(result, out_ptr, out_len) }
}

/// Forget one registered asset. Fills that reference it paint the missing placeholder.
///
/// # Safety
/// `id_ptr` must address `id_len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_asset_remove(id_ptr: *const u8, id_len: u32) {
    if let Ok(id) = unsafe { read_asset_id(id_ptr, id_len) } {
        lh_render::assets::remove(&id);
    }
}

/// Forget every registered asset.
#[unsafe(no_mangle)]
pub extern "C" fn lh_asset_clear() {
    lh_render::assets::clear();
}

/// Name the layers that later projections draw as grey boxes, as a JSON array of ids; `[]` draws
/// everything again. See [`crate::projection::withhold`]. Status `0` done, `1` not a list of ids.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_withhold(in_ptr: *const u8, in_len: u32) -> i32 {
    if in_ptr.is_null() {
        return 1;
    }
    let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
    match serde_json::from_slice(bytes) {
        Ok(ids) => {
            crate::projection::withhold(ids);
            0
        }
        Err(_) => 1,
    }
}

#[derive(Deserialize)]
struct OutlineRequest {
    document: Value,
    /// The same document as a file holds it, for the layout.
    #[serde(default)]
    file: Option<Value>,
    node_id: String,
}

#[derive(Deserialize)]
struct FlattenRequest {
    document: Value,
    /// The same document as a file holds it, for the layout.
    #[serde(default)]
    file: Option<Value>,
    layer_ids: Vec<String>,
}

/// Outline the first visible stroke of one layer of a document, as a plan of
/// ordinary operations plus the list of what goes. Status `0` is the plan;
/// status `1` is `{"ok":false,"code","error"}`. Needs no session.
///
/// # Safety
/// Same as [`lh_bidi`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_outline_stroke(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = if in_ptr.is_null() {
        Err("empty request".to_string())
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        serde_json::from_slice::<OutlineRequest>(bytes).map_err(|err| err.to_string())
    };
    let (status, json) = match parsed {
        Ok(request) => match crate::outline_commands::outline_stroke_plan(
            &crate::outline_commands::with_file_form(request.document, request.file),
            &request.node_id,
        ) {
            Ok(plan) => (0, plan.to_json().to_string()),
            Err(err) => (
                1,
                serde_json::json!({ "ok": false, "code": err.code(), "error": err.to_string() })
                    .to_string(),
            ),
        },
        Err(message) => (1, error_json(&message)),
    };
    unsafe { write_out(out_ptr, out_len, &json) };
    status
}

/// Flatten sibling layers of a document into the first, as a plan of
/// ordinary operations plus the list of what goes. Status and shape as
/// [`lh_outline_stroke`]. Needs no session.
///
/// # Safety
/// Same as [`lh_bidi`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_flatten(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let parsed = if in_ptr.is_null() {
        Err("empty request".to_string())
    } else {
        let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
        serde_json::from_slice::<FlattenRequest>(bytes).map_err(|err| err.to_string())
    };
    let (status, json) = match parsed {
        Ok(request) => {
            let document = crate::outline_commands::with_file_form(request.document, request.file);
            let ids: Vec<&str> = request.layer_ids.iter().map(String::as_str).collect();
            match crate::outline_commands::flatten_plan(&document, &ids) {
                Ok(plan) => (0, plan.to_json().to_string()),
                Err(err) => (1, serde_json::json!({ "ok": false, "code": err.code(), "error": err.to_string() }).to_string()),
            }
        }
        Err(message) => (1, error_json(&message)),
    };
    unsafe { write_out(out_ptr, out_len, &json) };
    status
}

/// Drop the live session and its raster buffers.
#[unsafe(no_mangle)]
pub extern "C" fn lh_dispose() {
    MOTION.replace(Motion::default());
    let mut guard = session().lock().unwrap_or_else(|err| err.into_inner());
    if let Some(mut opened) = guard.take() {
        opened.dispose();
    }
}

unsafe fn read_open(in_ptr: *const u8, in_len: u32) -> Result<OpenArgs, crate::AdapterError> {
    if in_ptr.is_null() {
        return Err(crate::AdapterError::Document("empty request".to_string()));
    }
    let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
    let text =
        std::str::from_utf8(bytes).map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    let request: OpenRequest =
        serde_json::from_str(text).map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    let json = serde_json::to_string(&request.document)
        .map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    let profile = match request.profile.as_deref() {
        None | Some("rectangles") => ProjectionProfile::Rectangles,
        Some("shapes") => ProjectionProfile::Shapes,
        Some(other) => {
            return Err(crate::AdapterError::Document(format!(
                "unknown projection profile {other}"
            )));
        }
    };
    let region = request.region.map(|region| region.region()).transpose()?;
    Ok((json, request.width, request.height, profile, region))
}

unsafe fn read_project<'a>(
    in_ptr: *const u8,
    in_len: u32,
) -> Result<ProjectArgs<'a>, crate::AdapterError> {
    if in_ptr.is_null() {
        return Err(crate::AdapterError::Document("empty request".to_string()));
    }
    let bytes: &'a [u8] = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
    let text =
        std::str::from_utf8(bytes).map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    let request: ProjectRequest<'a> =
        serde_json::from_str(text).map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    let profile = parse_profile(request.profile.as_deref())?;
    let region = request.region.map(|region| region.region()).transpose()?;
    Ok(ProjectArgs {
        json: request.document.get(),
        width: request.width,
        height: request.height,
        profile,
        raster: request.raster.unwrap_or(true),
        reuse: request.reuse.unwrap_or(false),
        full_effects: request.full_effects.unwrap_or(false),
        resampling: parse_resampling(request.resampling.as_deref())?,
        region,
    })
}

unsafe fn read_patch(in_ptr: *const u8, in_len: u32) -> Result<PatchRequest, crate::AdapterError> {
    if in_ptr.is_null() {
        return Err(crate::AdapterError::Document("empty request".to_string()));
    }
    let bytes = unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) };
    let text =
        std::str::from_utf8(bytes).map_err(|err| crate::AdapterError::Document(err.to_string()))?;
    serde_json::from_str(text).map_err(|err| crate::AdapterError::Document(err.to_string()))
}

unsafe fn write_out(out_ptr: *mut u32, out_len: *mut u32, json: &str) {
    unsafe { write_bytes(out_ptr, out_len, json.as_bytes()) }
}

/// Pack bytes as a zlib stream ([`crate::deflate`]). Returns 0 and the stream in the out pointers,
/// or 1 and nothing.
///
/// # Safety
/// `in_ptr` must address `in_len` readable bytes. `out_ptr` and `out_len` must be writable and
/// 4-byte aligned.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_deflate(
    in_ptr: *const u8,
    in_len: u32,
    out_ptr: *mut u32,
    out_len: *mut u32,
) -> i32 {
    let bytes = if in_ptr.is_null() {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(in_ptr, in_len as usize) }
    };
    let packed = crate::deflate(bytes);
    unsafe { write_bytes(out_ptr, out_len, &packed) };
    i32::from(packed.is_empty())
}

unsafe fn write_bytes(out_ptr: *mut u32, out_len: *mut u32, bytes: &[u8]) {
    let len = u32::try_from(bytes.len()).unwrap_or(0);
    let ptr = unsafe { lh_alloc(len) };
    if ptr.is_null() || len == 0 {
        unsafe {
            out_ptr.write_unaligned(0);
            out_len.write_unaligned(0);
        }
        return;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, len as usize);
        out_ptr.write_unaligned(ptr as usize as u32);
        out_len.write_unaligned(len);
    }
}

fn error_json(message: &str) -> String {
    serde_json::json!({ "ok": false, "error": message }).to_string()
}
