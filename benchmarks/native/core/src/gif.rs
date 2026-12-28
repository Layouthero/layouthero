//! What a GIF holds, from its blocks only: no pixel is decoded. Mirrors `gifInfo` in
//! `packages/core/src/image.ts`; both cores read the same shared cases.

/// The most frames a GIF may hold.
pub const MAX_GIF_FRAMES: usize = 1_000;

/// What a GIF holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GifInfo {
    pub width: u16,
    pub height: u16,
    pub frames: usize,
    /// `None`: no loop block. `Some(0)`: forever. Any other number: that many times again after the first.
    pub loop_count: Option<u16>,
    /// The sum of the frame delays in milliseconds; a delay of 0 or 10 ms counts as 100 ms, as browsers do.
    pub duration_ms: u64,
}

fn u16(bytes: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([bytes[at], bytes[at + 1]])
}

fn colour_table(bytes: &[u8], at: &mut usize, packed: u8) -> Result<(), String> {
    if packed & 0x80 == 0 {
        return Ok(());
    }
    let table = 3usize << ((packed & 0x07) + 1);
    if *at + table > bytes.len() {
        return Err("GIF colour table runs past the end of the bytes".to_string());
    }
    *at += table;
    Ok(())
}

/// Skip sub-blocks: a size byte, that many bytes, again until a zero. Every length is checked
/// against the end of the bytes, so a cut or hostile file errors and never loops forever.
fn sub_blocks(bytes: &[u8], at: &mut usize) -> Result<(), String> {
    loop {
        let Some(&size) = bytes.get(*at) else {
            return Err("GIF sub-block runs past the end of the bytes".to_string());
        };
        *at += 1;
        if size == 0 {
            return Ok(());
        }
        if *at + usize::from(size) > bytes.len() {
            return Err("GIF sub-block runs past the end of the bytes".to_string());
        }
        *at += usize::from(size);
    }
}

/// Walk a GIF's blocks and say what it holds, or an error when it is damaged.
pub fn gif_info(bytes: &[u8]) -> Result<GifInfo, String> {
    if bytes.len() < 13 {
        return Err("GIF file is too short".to_string());
    }
    let header =
        std::str::from_utf8(&bytes[..6]).map_err(|_| "GIF header is not text".to_string())?;
    if header != "GIF87a" && header != "GIF89a" {
        return Err("not a GIF file".to_string());
    }
    let width = u16(bytes, 6);
    let height = u16(bytes, 8);
    if width == 0 || height == 0 {
        return Err("GIF has a zero size".to_string());
    }
    let mut at = 13usize;
    colour_table(bytes, &mut at, bytes[10])?;
    let mut frames = 0usize;
    let mut duration = 0u64;
    let mut loop_count = None;
    let mut pending_delay: Option<u16> = None;
    while at < bytes.len() {
        let introducer = bytes[at];
        at += 1;
        match introducer {
            0x3b => {
                return if frames > 0 {
                    Ok(GifInfo {
                        width,
                        height,
                        frames,
                        loop_count,
                        duration_ms: duration,
                    })
                } else {
                    Err("GIF has no frame".to_string())
                };
            }
            0x21 => {
                let Some(&label) = bytes.get(at) else {
                    return Err("GIF extension runs past the end of the bytes".to_string());
                };
                at += 1;
                if label == 0xf9 {
                    if at + 6 > bytes.len() || bytes[at] != 4 || bytes[at + 5] != 0 {
                        return Err("GIF graphic control block is damaged".to_string());
                    }
                    pending_delay = Some(u16(bytes, at + 2));
                    at += 6;
                } else if label == 0xff {
                    if at >= bytes.len() || bytes[at] != 11 || at + 12 > bytes.len() {
                        return Err("GIF application block is damaged".to_string());
                    }
                    let id = std::str::from_utf8(&bytes[at + 1..at + 12]).unwrap_or("");
                    at += 12;
                    if id == "NETSCAPE2.0" || id == "ANIMEXTS1.0" {
                        if at < bytes.len()
                            && bytes[at] == 3
                            && at + 4 <= bytes.len()
                            && bytes[at + 1] == 1
                        {
                            loop_count = Some(u16(bytes, at + 2));
                        }
                    }
                    sub_blocks(bytes, &mut at)?;
                } else {
                    sub_blocks(bytes, &mut at)?;
                }
            }
            0x2c => {
                if at + 9 > bytes.len() {
                    return Err("GIF image descriptor runs past the end of the bytes".to_string());
                }
                let packed = bytes[at + 8];
                at += 9;
                colour_table(bytes, &mut at, packed)?;
                if at >= bytes.len() {
                    return Err("GIF image data runs past the end of the bytes".to_string());
                }
                at += 1; // LZW minimum code size.
                sub_blocks(bytes, &mut at)?;
                frames += 1;
                if frames > MAX_GIF_FRAMES {
                    return Err("GIF has more than 1,000 frames".to_string());
                }
                duration += match pending_delay {
                    None | Some(0 | 1) => 100,
                    Some(delay) => u64::from(delay) * 10,
                };
                pending_delay = None;
            }
            _ => return Err("GIF block is not known".to_string()),
        }
    }
    // A clean end right after a whole frame is as good as a trailer.
    if frames > 0 {
        Ok(GifInfo {
            width,
            height,
            frames,
            loop_count,
            duration_ms: duration,
        })
    } else {
        Err("GIF has no frame".to_string())
    }
}
