//! What a vector file takes beside the flattened glyph contours, kept only while one is made. The painter
//! draws the contours; an SVG takes the curves themselves, so letters stay sharp at any size, or, asked for
//! text as text, the words and where they stand.

use std::cell::RefCell;
use std::collections::HashMap;

/// One step of an outline from where the step before it ended.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CurveStep {
    Line(f32, f32),
    /// Control point, end.
    Quad([f32; 4]),
    /// Two control points, end.
    Cubic([f32; 6]),
}

/// The closed outline that one contour was cut from.
#[derive(Debug, Clone, PartialEq)]
pub struct Curve {
    pub start: (f32, f32),
    pub steps: Vec<CurveStep>,
}

/// Letters of one face, size and direction that stand together on a line.
#[derive(Debug, Clone, PartialEq)]
pub struct Words {
    /// The characters in reading order.
    pub text: String,
    /// The left end on the baseline, and how far the letters reach.
    pub x: f32,
    pub baseline: f32,
    pub width: f32,
    pub size: f32,
    /// The id of the face.
    pub face: String,
    /// The letters read from right to left.
    pub rtl: bool,
}

/// What a contour is found by: its points, bit for bit.
pub type ContourKey = Vec<(u32, u32)>;

#[derive(Debug, Default)]
pub struct CurveBook {
    curves: HashMap<ContourKey, Curve>,
    words: Vec<Words>,
    /// The words each contour of a letter belongs to.
    of: HashMap<ContourKey, usize>,
}

impl CurveBook {
    /// The curve a contour was cut from.
    #[must_use]
    pub fn curve(&self, contour: &[(f32, f32)]) -> Option<&Curve> {
        self.curves.get(&contour_key(contour))
    }

    /// The words whose letters a contour draws, and their number.
    #[must_use]
    pub fn words(&self, contour: &[(f32, f32)]) -> Option<(usize, &Words)> {
        let number = *self.of.get(&contour_key(contour))?;
        Some((number, self.words.get(number)?))
    }
}

/// What a contour is found by: its points, bit for bit.
#[must_use]
pub fn contour_key(points: &[(f32, f32)]) -> ContourKey {
    points
        .iter()
        .map(|(x, y)| (x.to_bits(), y.to_bits()))
        .collect()
}

thread_local! {
    static BOOK: RefCell<Option<CurveBook>> = const { RefCell::new(None) };
}

/// Run `shape` and keep the curves and the words of every glyph it makes on this thread.
pub fn with_curves<T>(shape: impl FnOnce() -> T) -> (T, CurveBook) {
    let outer = BOOK.with(|book| book.replace(Some(CurveBook::default())));
    let out = shape();
    let made = BOOK.with(|book| book.replace(outer));
    (out, made.unwrap_or_default())
}

pub(crate) fn recording() -> bool {
    BOOK.with(|book| book.borrow().is_some())
}

pub(crate) fn record(contour: &[(f32, f32)], curve: Curve) {
    BOOK.with(|book| {
        if let Some(book) = book.borrow_mut().as_mut() {
            book.curves.insert(contour_key(contour), curve);
        }
    });
}

pub(crate) fn record_words(words: Words, contours: Vec<ContourKey>) {
    BOOK.with(|book| {
        if let Some(book) = book.borrow_mut().as_mut() {
            let number = book.words.len();
            book.words.push(words);
            book.of
                .extend(contours.into_iter().map(|key| (key, number)));
        }
    });
}
