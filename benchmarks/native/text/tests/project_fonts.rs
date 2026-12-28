//! Fonts of a project (`fonts.project.1`): the checks of a stranger's file and what the shaper draws
//! with a file that was taken. The fixtures are built by `scripts/fonts/make-test-fonts.mjs`.

use lh_text::{
    FontFileError, FontFileInfo, MAX_FONT_BYTES, PINNED_FONT_ID, TextStyleOptions, inspect_font,
    letters_not_in_project_face, pinned_font_chain, register_project_font,
    shape_ink_with_chain_opts,
};

const REGULAR: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-regular.ttf");
const POLISH: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-polish.ttf");
const VARIABLE: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-variable.ttf");
const CFF: &[u8] = include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-cff.otf");
const ICONS: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-icons.ttf");
const RESTRICTED: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-restricted.ttf");

/// A stand-in for the SHA-256 the host names a file by.
fn hash(of: u8) -> String {
    format!("{of:02x}").repeat(32)
}

fn face(of: u8, bytes: &[u8], weight: u16) -> String {
    register_project_font(&hash(of), bytes).unwrap();
    format!("font:{}@{weight}", hash(of))
}

/// Left and right edge of all outlines.
fn span(font_id: &str, text: &str) -> (f32, f32) {
    let chain = pinned_font_chain(font_id).unwrap();
    let report = shape_ink_with_chain_opts(
        &chain,
        text,
        100.0,
        10_000.0,
        0.0,
        0.0,
        &TextStyleOptions::default(),
    )
    .unwrap();
    report
        .contours
        .iter()
        .flatten()
        .fold((f32::MAX, f32::MIN), |(low, high), point| {
            (low.min(point.0), high.max(point.0))
        })
}

#[test]
fn reads_static_variable_and_cff_files() {
    let info = |weight, weight_range| FontFileInfo {
        weight,
        weight_range,
    };
    assert_eq!(inspect_font(REGULAR), Ok(info(400, None)));
    assert_eq!(inspect_font(VARIABLE), Ok(info(400, Some((100, 900)))));
    assert_eq!(inspect_font(CFF), Ok(info(400, None)));
}

#[test]
fn each_refusal_has_its_own_error() {
    assert_eq!(inspect_font(RESTRICTED), Err(FontFileError::NotEmbeddable));
    for signature in [b"wOFF", b"wOF2", b"ttcf"] {
        let mut file = signature.to_vec();
        file.resize(64, 0);
        assert!(matches!(inspect_font(&file), Err(FontFileError::Format(_))));
    }
    let mut big = REGULAR.to_vec();
    big.resize(MAX_FONT_BYTES + 1, 0);
    assert!(matches!(
        inspect_font(&big),
        Err(FontFileError::TooLarge(_))
    ));
    assert!(matches!(
        inspect_font(&REGULAR[..REGULAR.len() - 40]),
        Err(FontFileError::Damaged(_))
    ));
    assert!(register_project_font(&hash(0xee), RESTRICTED).is_err());
    assert!(pinned_font_chain(&format!("font:{}@400", hash(0xee))).is_none());
}

#[test]
fn a_project_face_draws_the_file_and_falls_back_for_what_it_lacks() {
    let font = face(0x01, REGULAR, 400);
    // The box of "A" starts 40 units in and is 380 wide at 1000 units per em.
    assert_eq!(span(&font, "A"), (4.0, 42.0));
    assert_ne!(span(PINNED_FONT_ID, "A"), (4.0, 42.0));
    assert_eq!(
        letters_not_in_project_face(&font, "Aż ółż"),
        ['ż', 'ó', 'ł']
    );
    assert!(letters_not_in_project_face(&face(0x02, POLISH, 400), "Zażółć gęślą jaźń").is_empty());
    let chain = pinned_font_chain(&font).unwrap();
    let report = shape_ink_with_chain_opts(
        &chain,
        "Aż",
        100.0,
        1000.0,
        0.0,
        0.0,
        &TextStyleOptions::default(),
    )
    .unwrap();
    assert_eq!(report.fallbacks[0].font_id, PINNED_FONT_ID);
    assert!(report.missing_glyphs.is_none());
}

#[test]
fn a_cff_file_is_drawn() {
    assert_eq!(span(&face(0x03, CFF, 400), "A"), (4.0, 42.0));
}

#[test]
fn a_variable_file_draws_the_weight_that_is_asked_for() {
    let regular = face(0x04, VARIABLE, 400);
    // The fixture grows a box by 200 units at 900 and shrinks it by 100 at 100, and so its advance.
    assert_eq!(span(&regular, "A"), (4.0, 42.0));
    assert_eq!(span(&face(0x04, VARIABLE, 900), "A"), (4.0, 62.0));
    assert_eq!(span(&face(0x04, VARIABLE, 100), "A"), (4.0, 32.0));
    assert_eq!(span(&face(0x04, VARIABLE, 650), "A"), (4.0, 52.0));
    // The second letter starts after the varied advance of the first.
    let one = span(&face(0x04, VARIABLE, 900), "A").1;
    assert!((span(&face(0x04, VARIABLE, 900), "AA").1 - one - 66.0).abs() < 0.1);
}

#[test]
fn truncated_and_changed_bytes_give_an_answer_and_never_a_panic() {
    let mut seed = 20_261_224_u64;
    let mut next = move |limit: usize| {
        seed = seed.wrapping_mul(48_271) % 2_147_483_647;
        usize::try_from(seed).unwrap() % limit
    };
    let mut files = 0u32;
    let mut taken = 0u32;
    for (kind, original) in [REGULAR, VARIABLE, CFF].into_iter().enumerate() {
        for length in (0..original.len()).step_by(3) {
            let _ = inspect_font(&original[..length]);
        }
        for _ in 0..4000 {
            let mut bytes = original.to_vec();
            for _ in 0..=next(6) {
                let at = next(bytes.len());
                bytes[at] = u8::try_from(next(256)).unwrap();
            }
            files += 1;
            if inspect_font(&bytes).is_err() {
                continue;
            }
            taken += 1;
            // What passed the checks is shaped and outlined: the shaper must cope with it too.
            let sha = format!("{kind:02x}{taken:062x}");
            register_project_font(&sha, &bytes).unwrap();
            let chain = pinned_font_chain(&format!("font:{sha}@700")).unwrap();
            let _ = shape_ink_with_chain_opts(
                &chain,
                "Abc ąę 0123 fi.",
                16.0,
                200.0,
                0.0,
                0.0,
                &TextStyleOptions::default(),
            );
        }
    }
    assert!(taken > 0 && taken < files, "{taken} of {files}");
}

/// Inter has a picture of its own under U+E000. A symbol after letters the icon font lacks, which
/// Inter draws, is still the symbol of the icon font.
#[test]
fn a_symbol_after_letters_of_another_font_is_drawn_with_its_own_font() {
    let icons = face(0x1c, ICONS, 400);
    let width = |id: &str, text: &str| {
        let (low, high) = span(id, text);
        high - low
    };
    let own = width(&icons, "\u{E000}");
    let with_letters = width(&icons, "Home\u{E000}\u{E001}") - width(&icons, "Home\u{E001}");
    // The box of U+E000 is 500 units wide and advances 580, so at 100 px it adds 58 px.
    assert!((own - 50.0).abs() < 0.01, "{own}");
    assert!((with_letters - 58.0).abs() < 0.01, "{with_letters}");
    // Punctuation stays with the word before it, as it always did.
    assert!((width(&icons, "Home.") - width(PINNED_FONT_ID, "Home.")).abs() < 0.01);
}
