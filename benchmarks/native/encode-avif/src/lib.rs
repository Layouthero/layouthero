//! The AVIF encoder of picture export, a module of its own so that it is loaded only when an AVIF is written.
//! The host asks for memory with `lh_alloc`, writes RGBA there, calls `lh_encode` once and drops the module.

/// How much time the encoder spends for a smaller file, from 1 (most) to 10.
const SPEED: u8 = 9;

/// An AVIF of `width` x `height` pixels, with their transparency. `quality` is 1 to 100.
#[must_use]
pub fn encode(rgba: &[u8], width: u32, height: u32, quality: u8) -> Option<Vec<u8>> {
    if width == 0 || height == 0 || rgba.len() as u64 != u64::from(width) * u64::from(height) * 4 {
        return None;
    }
    let pixels: Vec<rgb::RGBA8> = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .map(|p| rgb::RGBA8::new(p[0], p[1], p[2], p[3]))
        .collect();
    let picture = imgref::Img::new(pixels.as_slice(), width as usize, height as usize);
    let encoder = ravif::Encoder::new()
        .with_quality(f32::from(quality))
        .with_alpha_quality(f32::from(quality))
        .with_speed(SPEED);
    Some(encoder.encode_rgba(picture).ok()?.avif_file)
}

/// Memory for `len` bytes of pixels. It lives as long as the module.
#[unsafe(no_mangle)]
pub extern "C" fn lh_alloc(len: u32) -> *mut u8 {
    Box::leak(vec![0_u8; len as usize].into_boxed_slice()).as_mut_ptr()
}

/// The file as `address << 32 | length`, or 0 when it cannot be written.
///
/// # Safety
///
/// `rgba` is memory from `lh_alloc` for `width * height * 4` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lh_encode(rgba: *const u8, width: u32, height: u32, quality: u32) -> u64 {
    let len = width as usize * height as usize * 4;
    // SAFETY: the caller's contract above.
    let pixels = unsafe { std::slice::from_raw_parts(rgba, len) };
    let Some(file) = encode(pixels, width, height, quality.clamp(1, 100) as u8) else {
        return 0;
    };
    let file = Box::leak(file.into_boxed_slice());
    ((file.as_ptr() as usize as u64) << 32) | file.len() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn holds(file: &[u8], what: &[u8]) -> bool {
        file.windows(what.len()).any(|part| part == what)
    }

    #[test]
    fn writes_an_avif_that_keeps_transparency() {
        let rgba: Vec<u8> = (0..64 * 64)
            .flat_map(|i| [200, 20, 30, if i % 64 < 32 { 0 } else { 255 }])
            .collect();
        let file = encode(&rgba, 64, 64, 80).unwrap();
        assert_eq!(&file[4..12], b"ftypavif");
        assert!(holds(&file, b"urn:mpeg:mpegB:cicp:systems:auxiliary:alpha"));
    }

    #[test]
    fn refuses_pixels_that_do_not_fit_the_size() {
        assert!(encode(&[0; 12], 2, 2, 80).is_none());
    }
}
