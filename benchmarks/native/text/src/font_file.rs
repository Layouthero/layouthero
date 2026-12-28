//! What a font file is, checked before the shaper sees one byte of it (`fonts.project.1`).
//!
//! The file is data from a stranger: every offset is checked, every loop is bounded by the size of
//! the file, and a broken file gives a [`FontFileError`]. Mirrors `fontFile.ts` in the core, and adds
//! the bound on the work of CFF charstrings, which only the engine needs.

use std::collections::HashMap;
use thiserror::Error;

/// One file; the same cap as every asset.
pub const MAX_FONT_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_GLYPHS: usize = 30_000;
pub const MAX_TABLES: usize = 80;
/// One TrueType glyph after its components are put together.
pub const MAX_GLYPH_POINTS: usize = 20_000;
pub const MAX_GLYPH_PARTS: usize = 256;
pub const MAX_COMPONENT_DEPTH: usize = 8;
/// Tokens of one CFF glyph with its subroutines, and of all glyphs of a file.
pub const MAX_CHARSTRING_TOKENS: usize = 20_000;
pub const MAX_FONT_TOKENS: usize = 10_000_000;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum FontFileError {
    #[error("FONT_TOO_LARGE: {0}")]
    TooLarge(&'static str),
    #[error("FONT_FORMAT: {0}")]
    Format(&'static str),
    #[error("FONT_DAMAGED: {0}")]
    Damaged(&'static str),
    #[error("FONT_NOT_EMBEDDABLE: the file forbids embedding")]
    NotEmbeddable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FontFileInfo {
    /// Weight of a static file, default weight of a variable one.
    pub weight: u16,
    /// Lowest and highest weight of a variable file with a weight axis.
    pub weight_range: Option<(u16, u16)>,
}

type Result<T> = std::result::Result<T, FontFileError>;

/// Whether the bytes start like a font file, readable here or not.
#[must_use]
pub fn looks_like_font(bytes: &[u8]) -> bool {
    matches!(
        bytes.get(..4),
        Some([0, 1, 0, 0] | b"OTTO" | b"true" | b"ttcf" | b"wOFF" | b"wOF2")
    )
}

#[derive(Clone, Copy)]
struct Table<'a>(&'a [u8]);

const SHORT: FontFileError = FontFileError::Damaged("a table ends too early");

impl<'a> Table<'a> {
    fn len(self) -> usize {
        self.0.len()
    }
    fn part(self, at: usize, size: usize) -> Result<Table<'a>> {
        at.checked_add(size)
            .and_then(|end| self.0.get(at..end))
            .map(Table)
            .ok_or(SHORT)
    }
    fn u8(self, at: usize) -> Result<u8> {
        self.0.get(at).copied().ok_or(SHORT)
    }
    fn u16(self, at: usize) -> Result<u16> {
        let bytes = self.part(at, 2)?.0;
        Ok(u16::from_be_bytes([bytes[0], bytes[1]]))
    }
    fn i16(self, at: usize) -> Result<i16> {
        Ok(i16::from_ne_bytes(self.u16(at)?.to_ne_bytes()))
    }
    fn u32(self, at: usize) -> Result<u32> {
        let bytes = self.part(at, 4)?.0;
        Ok(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }
    fn offset(self, at: usize) -> Result<usize> {
        usize::try_from(self.u32(at)?).map_err(|_| SHORT)
    }
}

type Tables<'a> = HashMap<[u8; 4], Table<'a>>;

fn directory(bytes: &[u8]) -> Result<Tables<'_>> {
    if bytes.len() > MAX_FONT_BYTES {
        return Err(FontFileError::TooLarge("the file is larger than the limit"));
    }
    if !matches!(bytes.get(..4), Some([0, 1, 0, 0] | b"OTTO" | b"true")) {
        return Err(FontFileError::Format("not a TTF or OTF file"));
    }
    let file = Table(bytes);
    let count = usize::from(file.u16(4)?);
    if count == 0 {
        return Err(FontFileError::Damaged("no tables"));
    }
    if count > MAX_TABLES {
        return Err(FontFileError::TooLarge("too many tables"));
    }
    let end = 12 + count * 16;
    let mut tables = Tables::new();
    for index in 0..count {
        let record = 12 + index * 16;
        let tag: [u8; 4] = file.part(record, 4)?.0.try_into().map_err(|_| SHORT)?;
        let offset = file.offset(record + 8)?;
        let length = file.offset(record + 12)?;
        if offset < end {
            return Err(FontFileError::Damaged("a table lies inside the directory"));
        }
        let table = file
            .part(offset, length)
            .map_err(|_| FontFileError::Damaged("a table lies outside the file"))?;
        if tables.insert(tag, table).is_some() {
            return Err(FontFileError::Damaged("a table twice"));
        }
    }
    if tables.contains_key(b"CFF2") {
        return Err(FontFileError::Format(
            "variable OpenType with CFF2 outlines",
        ));
    }
    if !tables.contains_key(b"glyf") && !tables.contains_key(b"CFF ") {
        return Err(FontFileError::Format("no TrueType or CFF outlines"));
    }
    Ok(tables)
}

fn required<'a>(tables: &Tables<'a>, tag: &[u8; 4]) -> Result<Table<'a>> {
    tables
        .get(tag)
        .copied()
        .ok_or(FontFileError::Damaged("a required table is missing"))
}

fn glyph_count(tables: &Tables<'_>, most: usize) -> Result<usize> {
    let head = required(tables, b"head")?;
    if head.len() < 54 {
        return Err(FontFileError::Damaged("head is too short"));
    }
    if !(16..=16384).contains(&head.u16(18)?) {
        return Err(FontFileError::Damaged("units per em"));
    }
    let count = usize::from(required(tables, b"maxp")?.u16(4)?);
    if count == 0 {
        return Err(FontFileError::Damaged("no glyphs"));
    }
    if count > most {
        return Err(FontFileError::TooLarge("too many glyphs"));
    }
    let hhea = required(tables, b"hhea")?;
    if hhea.len() < 36 {
        return Err(FontFileError::Damaged("hhea is too short"));
    }
    let metrics = usize::from(hhea.u16(34)?);
    if metrics == 0 || metrics > count {
        return Err(FontFileError::Damaged("more advances than glyphs"));
    }
    if required(tables, b"hmtx")?.len() < metrics * 4 + (count - metrics) * 2 {
        return Err(FontFileError::Damaged("hmtx is too short"));
    }
    Ok(count)
}

struct Outline {
    points: usize,
    parts: Vec<usize>,
}

fn simple_glyph(glyph: Table<'_>, contours: usize) -> Result<usize> {
    let mut points = 0usize;
    for index in 0..contours {
        let end = usize::from(glyph.u16(10 + index * 2)?);
        if index > 0 && end < points {
            return Err(FontFileError::Damaged("contour ends do not rise"));
        }
        points = end + 1;
    }
    if points > MAX_GLYPH_POINTS {
        return Err(FontFileError::TooLarge("a glyph of too many points"));
    }
    let instructions = usize::from(glyph.u16(10 + contours * 2)?);
    let mut at = 12 + contours * 2 + instructions;
    let mut read = 0usize;
    let mut coordinates = 0usize;
    while read < points {
        let flag = glyph.u8(at)?;
        at += 1;
        let mut times = 1;
        if flag & 0x08 != 0 {
            times += usize::from(glyph.u8(at)?);
            at += 1;
        }
        let width = |short: u8, same: u8| {
            if flag & short != 0 {
                1
            } else if flag & same != 0 {
                0
            } else {
                2
            }
        };
        coordinates += times * (width(0x02, 0x10) + width(0x04, 0x20));
        read += times;
    }
    if read > points {
        return Err(FontFileError::Damaged("more flags than points"));
    }
    if at + coordinates > glyph.len() {
        return Err(FontFileError::Damaged(
            "a glyph ends inside its coordinates",
        ));
    }
    Ok(points)
}

fn composite_glyph(glyph: Table<'_>, count: usize) -> Result<Vec<usize>> {
    let mut parts = Vec::new();
    let mut at = 10;
    loop {
        let flags = glyph.u16(at)?;
        let component = usize::from(glyph.u16(at + 2)?);
        if component >= count {
            return Err(FontFileError::Damaged(
                "a component that is not in the file",
            ));
        }
        parts.push(component);
        if parts.len() > MAX_GLYPH_PARTS {
            return Err(FontFileError::TooLarge("a glyph of too many parts"));
        }
        at += 4 + if flags & 0x0001 != 0 { 4 } else { 2 };
        if flags & 0x0008 != 0 {
            at += 2;
        } else if flags & 0x0040 != 0 {
            at += 4;
        } else if flags & 0x0080 != 0 {
            at += 8;
        }
        if at > glyph.len() {
            return Err(FontFileError::Damaged("a component ends too early"));
        }
        if flags & 0x0020 == 0 {
            return Ok(parts);
        }
    }
}

/// Points and parts of `index` with its components put together.
fn expand(
    glyphs: &[Outline],
    index: usize,
    depth: usize,
    open: &mut [bool],
    total: &mut [Option<(usize, usize)>],
) -> Result<(usize, usize)> {
    if let Some(known) = total[index] {
        return Ok(known);
    }
    if open[index] {
        return Err(FontFileError::Damaged("a glyph that contains itself"));
    }
    if depth > MAX_COMPONENT_DEPTH {
        return Err(FontFileError::TooLarge("components nested too deep"));
    }
    open[index] = true;
    let glyph = &glyphs[index];
    let mut sum = (glyph.points, glyph.parts.len());
    for &part in &glyph.parts {
        let inner = expand(glyphs, part, depth + 1, open, total)?;
        sum = (sum.0 + inner.0, sum.1 + inner.1);
        if sum.0 > MAX_GLYPH_POINTS || sum.1 > MAX_GLYPH_PARTS {
            return Err(FontFileError::TooLarge("a glyph of too many points"));
        }
    }
    open[index] = false;
    total[index] = Some(sum);
    Ok(sum)
}

fn check_glyf(tables: &Tables<'_>, count: usize) -> Result<()> {
    let glyf = required(tables, b"glyf")?;
    let loca = required(tables, b"loca")?;
    let long = required(tables, b"head")?.u16(50)?;
    if long > 1 {
        return Err(FontFileError::Damaged("unknown glyph index format"));
    }
    let offset = |index: usize| -> Result<usize> {
        if long == 1 {
            loca.offset(index * 4)
        } else {
            Ok(usize::from(loca.u16(index * 2)?) * 2)
        }
    };
    let mut glyphs = Vec::with_capacity(count);
    let mut start = offset(0)?;
    for index in 0..count {
        let end = offset(index + 1)?;
        if end < start || end > glyf.len() {
            return Err(FontFileError::Damaged(
                "glyph offsets run backwards or past the end",
            ));
        }
        let mut outline = Outline {
            points: 0,
            parts: Vec::new(),
        };
        if end > start {
            let glyph = glyf.part(start, end - start)?;
            match usize::try_from(glyph.i16(0)?) {
                Ok(contours) => outline.points = simple_glyph(glyph, contours)?,
                Err(_) => outline.parts = composite_glyph(glyph, count)?,
            }
        }
        glyphs.push(outline);
        start = end;
    }
    let mut open = vec![false; count];
    let mut total = vec![None; count];
    for index in 0..count {
        expand(&glyphs, index, 0, &mut open, &mut total)?;
    }
    Ok(())
}

/// A CFF INDEX: `count` objects at offsets of `size` bytes.
#[derive(Clone, Copy)]
struct Index<'a> {
    table: Table<'a>,
    count: usize,
    size: usize,
    offsets: usize,
    data: usize,
    end: usize,
}

impl<'a> Index<'a> {
    fn empty(table: Table<'a>) -> Self {
        Self {
            table,
            count: 0,
            size: 1,
            offsets: 0,
            data: 0,
            end: 0,
        }
    }

    fn read(table: Table<'a>, at: usize) -> Result<Self> {
        let count = usize::from(table.u16(at)?);
        if count == 0 {
            return Ok(Self {
                end: at + 2,
                ..Self::empty(table)
            });
        }
        let size = usize::from(table.u8(at + 2)?);
        if !(1..=4).contains(&size) {
            return Err(FontFileError::Damaged("CFF offset size"));
        }
        let offsets = at + 3;
        let data = offsets + (count + 1) * size - 1;
        let mut index = Self {
            table,
            count,
            size,
            offsets,
            data,
            end: 0,
        };
        index.end = data + index.offset(count)?;
        table.part(at, index.end - at)?;
        Ok(index)
    }

    fn offset(&self, index: usize) -> Result<usize> {
        let at = self.offsets + index * self.size;
        let bytes = self.table.part(at, self.size)?.0;
        Ok(bytes
            .iter()
            .fold(0, |value, byte| (value << 8) | usize::from(*byte)))
    }

    fn get(&self, index: usize) -> Result<&'a [u8]> {
        if index >= self.count {
            return Err(FontFileError::Damaged("CFF object out of range"));
        }
        let start = self.offset(index)?;
        let end = self.offset(index + 1)?;
        if start == 0 || end < start {
            return Err(FontFileError::Damaged("CFF offsets run backwards"));
        }
        Ok(self.table.part(self.data + start, end - start)?.0)
    }
}

/// The operators of a CFF DICT with the integers before them; real numbers read as 0.
fn dict(bytes: &[u8]) -> Result<HashMap<u16, Vec<i64>>> {
    let bytes = Table(bytes);
    let mut out = HashMap::new();
    let mut operands: Vec<i64> = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        let b0 = bytes.u8(at)?;
        at += 1;
        match b0 {
            0..=21 => {
                let operator = if b0 == 12 {
                    at += 1;
                    0x0c00 | u16::from(bytes.u8(at - 1)?)
                } else {
                    u16::from(b0)
                };
                out.insert(operator, std::mem::take(&mut operands));
            }
            28 => {
                operands.push(i64::from(bytes.i16(at)?));
                at += 2;
            }
            29 => {
                operands.push(i64::from(i32::from_ne_bytes(bytes.u32(at)?.to_ne_bytes())));
                at += 4;
            }
            30 => {
                loop {
                    let nibbles = bytes.u8(at)?;
                    at += 1;
                    if nibbles & 0x0f == 0x0f || nibbles >> 4 == 0x0f {
                        break;
                    }
                }
                operands.push(0);
            }
            32..=246 => operands.push(i64::from(b0) - 139),
            247..=250 => {
                operands.push((i64::from(b0) - 247) * 256 + i64::from(bytes.u8(at)?) + 108);
                at += 1;
            }
            251..=254 => {
                operands.push(-(i64::from(b0) - 251) * 256 - i64::from(bytes.u8(at)?) - 108);
                at += 1;
            }
            _ => return Err(FontFileError::Damaged("CFF dictionary")),
        }
        if operands.len() > 48 {
            return Err(FontFileError::Damaged("CFF dictionary"));
        }
    }
    Ok(out)
}

fn operand(dict: &HashMap<u16, Vec<i64>>, operator: u16, index: usize) -> Option<usize> {
    dict.get(&operator)
        .and_then(|values| values.get(index))
        .and_then(|value| usize::try_from(*value).ok())
}

/// The local subroutines the Private DICT of `font` names.
fn local_subrs<'a>(table: Table<'a>, font: &HashMap<u16, Vec<i64>>) -> Result<Index<'a>> {
    let (Some(size), Some(at)) = (operand(font, 18, 0), operand(font, 18, 1)) else {
        return Ok(Index::empty(table));
    };
    let private = dict(table.part(at, size)?.0)?;
    match operand(&private, 19, 0) {
        Some(subrs) => Index::read(table, at + subrs),
        None => Ok(Index::empty(table)),
    }
}

/// Runs a charstring only far enough to count its tokens: numbers are pushed, subroutines are
/// entered, stems are counted so that the bytes of a hint mask are stepped over.
struct Walk<'a> {
    global: Index<'a>,
    local: Index<'a>,
    tokens: usize,
    operands: usize,
    last: i64,
    stems: usize,
}

impl Walk<'_> {
    /// True after `endchar`.
    fn run(&mut self, code: &[u8], depth: usize) -> Result<bool> {
        if depth > 10 {
            return Err(FontFileError::Damaged("CFF subroutines nested too deep"));
        }
        let code = Table(code);
        let mut at = 0;
        while at < code.len() {
            self.tokens += 1;
            if self.tokens > MAX_CHARSTRING_TOKENS {
                return Err(FontFileError::TooLarge("a glyph with too much to draw"));
            }
            let b0 = code.u8(at)?;
            at += 1;
            let number = match b0 {
                28 => {
                    at += 2;
                    Some(i64::from(code.i16(at - 2)?))
                }
                32..=246 => Some(i64::from(b0) - 139),
                247..=250 => {
                    at += 1;
                    Some((i64::from(b0) - 247) * 256 + i64::from(code.u8(at - 1)?) + 108)
                }
                251..=254 => {
                    at += 1;
                    Some(-(i64::from(b0) - 251) * 256 - i64::from(code.u8(at - 1)?) - 108)
                }
                255 => {
                    at += 4;
                    code.u32(at - 4)?;
                    Some(0)
                }
                _ => None,
            };
            if let Some(value) = number {
                self.last = value;
                self.operands += 1;
                continue;
            }
            match b0 {
                // callsubr, callgsubr
                10 | 29 => {
                    let subrs = if b0 == 10 { self.local } else { self.global };
                    let bias = match subrs.count {
                        0..1240 => 107,
                        1240..33900 => 1131,
                        _ => 32768,
                    };
                    let index = usize::try_from(self.last + bias)
                        .map_err(|_| FontFileError::Damaged("CFF subroutine out of range"))?;
                    self.operands = self.operands.saturating_sub(1);
                    if self.run(subrs.get(index)?, depth + 1)? {
                        return Ok(true);
                    }
                }
                11 => return Ok(false),
                14 => return Ok(true),
                // Stem hints, and the masks that follow them.
                1 | 3 | 18 | 23 => {
                    self.stems += self.operands / 2;
                    self.operands = 0;
                }
                19 | 20 => {
                    self.stems += self.operands / 2;
                    self.operands = 0;
                    at += self.stems.div_ceil(8);
                }
                12 => {
                    at += 1;
                    self.operands = 0;
                }
                _ => self.operands = 0,
            }
        }
        Ok(false)
    }
}

fn check_cff(tables: &Tables<'_>, glyphs: usize) -> Result<()> {
    let table = required(tables, b"CFF ")?;
    if table.u8(0)? != 1 {
        return Err(FontFileError::Format("unknown CFF version"));
    }
    let names = Index::read(table, usize::from(table.u8(2)?))?;
    let tops = Index::read(table, names.end)?;
    let strings = Index::read(table, tops.end)?;
    let global = Index::read(table, strings.end)?;
    let top = dict(tops.get(0)?)?;
    let at = operand(&top, 17, 0).ok_or(FontFileError::Damaged("CFF without charstrings"))?;
    let charstrings = Index::read(table, at)?;
    if charstrings.count != glyphs {
        return Err(FontFileError::Damaged("CFF glyph count differs"));
    }
    // A CID font has a Private DICT per font dictionary; FDSelect says which glyph uses which.
    let mut locals = Vec::new();
    let select = if let Some(array) = operand(&top, 0x0c24, 0) {
        let fonts = Index::read(table, array)?;
        if fonts.count > 256 {
            return Err(FontFileError::Damaged("too many CFF font dictionaries"));
        }
        for index in 0..fonts.count {
            locals.push(local_subrs(table, &dict(fonts.get(index)?)?)?);
        }
        operand(&top, 0x0c25, 0)
    } else {
        locals.push(local_subrs(table, &top)?);
        None
    };
    let mut fds = vec![0usize; glyphs];
    if let Some(at) = select {
        match table.u8(at)? {
            0 => {
                for (glyph, fd) in fds.iter_mut().enumerate() {
                    *fd = usize::from(table.u8(at + 1 + glyph)?);
                }
            }
            3 => {
                let ranges = usize::from(table.u16(at + 1)?);
                let mut filled = 0;
                for range in 0..ranges {
                    let record = at + 3 + range * 3;
                    let first = usize::from(table.u16(record)?);
                    let next = usize::from(table.u16(record + 3)?).min(glyphs);
                    let fd = usize::from(table.u8(record + 2)?);
                    if first < filled || next < first {
                        return Err(FontFileError::Damaged("CFF glyph ranges"));
                    }
                    fds[first.min(glyphs)..next].fill(fd);
                    filled = next;
                }
            }
            _ => return Err(FontFileError::Damaged("CFF glyph ranges")),
        }
    }
    let mut total = 0;
    for (glyph, fd) in fds.into_iter().enumerate() {
        let local = *locals
            .get(fd)
            .ok_or(FontFileError::Damaged("CFF font dictionary out of range"))?;
        let mut walk = Walk {
            global,
            local,
            tokens: 0,
            operands: 0,
            last: 0,
            stems: 0,
        };
        walk.run(charstrings.get(glyph)?, 0)?;
        total += walk.tokens;
        if total > MAX_FONT_TOKENS {
            return Err(FontFileError::TooLarge("glyphs with too much to draw"));
        }
    }
    Ok(())
}

/// Lowest, default and highest value of the `wght` axis.
fn weight_axis(tables: &Tables<'_>) -> Result<Option<(u16, u16, u16)>> {
    let Some(fvar) = tables.get(b"fvar").copied() else {
        return Ok(None);
    };
    let axes_at = usize::from(fvar.u16(4)?);
    let axes = usize::from(fvar.u16(8)?);
    let size = usize::from(fvar.u16(10)?);
    if axes > 16 || size < 20 {
        return Err(FontFileError::Damaged("variation axes"));
    }
    for index in 0..axes {
        let axis = axes_at + index * size;
        if fvar.part(axis, 4)?.0 != b"wght" {
            continue;
        }
        let fixed = |at: usize| -> Result<u16> {
            let value = i32::from_ne_bytes(fvar.u32(axis + at)?.to_ne_bytes());
            u16::try_from((i64::from(value) + 32768) >> 16)
                .map_err(|_| FontFileError::Damaged("weight axis"))
        };
        let (low, normal, high) = (fixed(4)?, fixed(8)?, fixed(12)?);
        if !(1 <= low && low <= normal && normal <= high && high <= 1000) {
            return Err(FontFileError::Damaged("weight axis"));
        }
        return Ok(Some((low, normal, high)));
    }
    Ok(None)
}

/// The height of the capital letters in font units (`OS/2` from version 2 on), when the file states one.
pub(crate) fn cap_height(bytes: &[u8]) -> Option<u16> {
    let tables = directory(bytes).ok()?;
    let os2 = tables.get(b"OS/2")?;
    if os2.u16(0).ok()? < 2 {
        return None;
    }
    let height = os2.i16(88).ok()?;
    u16::try_from(height).ok().filter(|height| *height > 0)
}

/// Check a whole font file.
///
/// # Errors
/// [`FontFileError`] says why the file is not taken.
pub fn inspect_font(bytes: &[u8]) -> Result<FontFileInfo> {
    inspect_font_of(bytes, MAX_GLYPHS)
}

/// [`inspect_font`] with another cap on glyphs, for the emoji and CJK fonts the app brings itself.
pub(crate) fn inspect_font_of(bytes: &[u8], most_glyphs: usize) -> Result<FontFileInfo> {
    let tables = directory(bytes)?;
    let glyphs = glyph_count(&tables, most_glyphs)?;
    if tables.contains_key(b"glyf") {
        check_glyf(&tables, glyphs)?;
    } else {
        check_cff(&tables, glyphs)?;
    }
    let os2 = tables.get(b"OS/2").copied();
    let embedding = match os2 {
        Some(table) => table.u16(8)?,
        None => 0,
    };
    // "Restricted" counts unless a bit that allows a use is set too; bitmap-only forbids outlines.
    if (embedding & 0x0002 != 0 && embedding & 0x000c == 0) || embedding & 0x0200 != 0 {
        return Err(FontFileError::NotEmbeddable);
    }
    let axis = weight_axis(&tables)?;
    let class = match os2 {
        Some(table) => table.u16(4)?,
        None => 400,
    };
    Ok(FontFileInfo {
        weight: axis.map_or_else(
            || if class == 0 { 400 } else { class.min(1000) },
            |(_, normal, _)| normal,
        ),
        weight_range: axis
            .filter(|(low, _, high)| low < high)
            .map(|(low, _, high)| (low, high)),
    })
}
