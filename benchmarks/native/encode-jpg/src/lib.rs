//! The JPG encoder of picture export, a module of its own so that it is loaded only when a JPG is written.
//! The host asks for memory with `lh_alloc`, writes RGBA there, calls `lh_encode` once and drops the module.

use image::codecs::jpeg::JpegEncoder;

/// A JPG of `width` x `height` pixels. `quality` is 1 to 100. JPG has no transparency: the alpha bytes are
/// dropped, so the caller lays the picture on its background first.
#[must_use]
pub fn encode(rgba: &[u8], width: u32, height: u32, quality: u8) -> Option<Vec<u8>> {
    if rgba.len() as u64 != u64::from(width) * u64::from(height) * 4 {
        return None;
    }
    let rgb: Vec<u8> = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
        .collect();
    let mut file = Vec::new();
    JpegEncoder::new_with_quality(&mut file, quality)
        .encode(&rgb, width, height, image::ExtendedColorType::Rgb8)
        .ok()?;
    Some(file)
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

    #[test]
    fn writes_a_jpg_that_reads_back_with_its_colours() {
        let rgba: Vec<u8> = (0..16 * 8).flat_map(|_| [200, 20, 30, 255]).collect();
        let file = encode(&rgba, 16, 8, 90).unwrap();
        let read = image::load_from_memory_with_format(&file, image::ImageFormat::Jpeg)
            .unwrap()
            .to_rgb8();
        assert_eq!(read.dimensions(), (16, 8));
        let [r, g, b] = read.get_pixel(5, 3).0;
        assert!(r.abs_diff(200) <= 2 && g.abs_diff(20) <= 2 && b.abs_diff(30) <= 2);
    }

    #[test]
    fn refuses_pixels_that_do_not_fit_the_size() {
        assert!(encode(&[0; 12], 2, 2, 90).is_none());
    }
}
