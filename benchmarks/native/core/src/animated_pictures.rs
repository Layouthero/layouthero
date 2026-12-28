//! A document names the SHA-256 of the pictures that move; the list is a fact about the asset,
//! not about one use of it. Mirrors `animatedPictures.ts` in the TypeScript core.

/// A document that keeps pictures that move.
pub const ANIMATED_PICTURES_FEATURE: &str = "images.animated.1";

/// The most pictures that may be named.
pub const MAX_ANIMATED_PICTURES: usize = 1_000;

/// Whether `value` is a SHA-256 hex string, as a file writes it.
#[must_use]
pub fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// Why `document.animated_pictures` cannot be taken: it is written only when it is not empty.
#[must_use]
pub fn animated_pictures_error(pictures: Option<&[String]>) -> Option<String> {
    let pictures = pictures?;
    if pictures.is_empty() {
        return Some("animated_pictures must not be empty".to_string());
    }
    if pictures.len() > MAX_ANIMATED_PICTURES {
        return Some(format!(
            "animated_pictures has more than {MAX_ANIMATED_PICTURES} pictures"
        ));
    }
    if pictures.iter().any(|entry| !is_sha256_hex(entry)) {
        return Some("animated_pictures holds a value that is no SHA-256".to_string());
    }
    pictures
        .windows(2)
        .any(|pair| pair[0] >= pair[1])
        .then(|| "animated_pictures must be sorted, without doubles".to_string())
}

#[cfg(test)]
mod tests {
    use crate::{ANIMATED_PICTURES_FEATURE, animated_pictures_error, from_json, to_json};

    fn json(animated_pictures: &str) -> String {
        format!(
            r#"{{"manifest":{{"format_version":1,"document_id":"d","project_id":"p","title":"t","created_at":"2026-12-25T00:00:00Z","updated_at":"2026-12-25T00:00:00Z","pages":[],"active_branch":null,"revision":1}},"tokens":[],"components":[]{animated_pictures}}}"#
        )
    }

    #[test]
    fn the_list_reads_back_and_names_its_feature() {
        let plain = from_json(&json("")).expect("plain");
        let written = to_json(&plain).expect("write");
        assert!(
            !written.contains("animated_pictures") && !written.contains(ANIMATED_PICTURES_FEATURE)
        );
        let document = from_json(&json(r#","animated_pictures":["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]"#)).expect("listed");
        let written = to_json(&document).expect("write");
        assert!(written.contains("\"animated_pictures\":[\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"]"), "{written}");
        assert!(written.contains(ANIMATED_PICTURES_FEATURE), "{written}");
    }

    #[test]
    fn only_sorted_unique_sha256_lists_are_taken() {
        assert!(animated_pictures_error(None).is_none());
        assert!(animated_pictures_error(Some(&[])).is_some());
        assert!(animated_pictures_error(Some(&["b".repeat(64), "a".repeat(64)])).is_some());
        assert!(animated_pictures_error(Some(&["a".repeat(64), "a".repeat(64)])).is_some());
        assert!(animated_pictures_error(Some(&["nope".to_string()])).is_some());
        assert!(animated_pictures_error(Some(&["a".repeat(64)])).is_none());
    }
}
