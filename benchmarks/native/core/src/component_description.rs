//! V5-F10: the words a person gives a component to find it by (`components.description.1`). Mirrors
//! `componentDescription.ts`.

use serde_json::Value;

use crate::{Component, Document};

pub const COMPONENT_DESCRIPTION_FEATURE: &str = "components.description.1";
pub const MAX_DESCRIPTION: usize = 2_000;
pub const MAX_KEYWORDS: usize = 20;
pub const MAX_KEYWORD: usize = 40;

/// White space to either core: this one holds the next line mark, and the web core also counts the
/// byte order mark.
fn is_blank(text: &str) -> bool {
    text.chars().all(|c| c.is_whitespace() || c == '\u{feff}')
}

/// Characters are counted as code points, as in the web core.
fn is_words(text: &str, max: usize) -> bool {
    !is_blank(text) && text.chars().count() <= max
}

fn description_issue(description: &str) -> Option<&'static str> {
    if is_blank(description) {
        return Some("description must be a text that is not empty");
    }
    (description.chars().count() > MAX_DESCRIPTION)
        .then_some("description has more than 2000 characters")
}

fn keywords_issue(keywords: &[String]) -> Option<&'static str> {
    if keywords.is_empty() {
        return Some("keywords must be a list that is not empty");
    }
    if keywords.len() > MAX_KEYWORDS {
        return Some("has more than 20 keywords");
    }
    (!keywords.iter().all(|word| is_words(word, MAX_KEYWORD)))
        .then_some("has a keyword that is empty or longer than 40 characters")
}

/// What is wrong with the description or the words of a component, if anything.
pub(crate) fn words_issue(component: &Component) -> Option<&'static str> {
    component
        .description
        .as_deref()
        .and_then(description_issue)
        .or_else(|| component.keywords.as_deref().and_then(keywords_issue))
}

pub(crate) fn component_uses_description(component: &Component) -> bool {
    component.description.is_some() || component.keywords.is_some()
}

/// A word given twice, also in other letter case, is kept once, as it was first given.
fn unique_words(words: &mut Vec<String>) {
    let mut seen = std::collections::HashSet::new();
    words.retain(|word| seen.insert(word.to_lowercase()));
}

/// The words as a command keeps them. An empty text and an empty list are how a person takes them
/// away: the keys go with them. A word given twice stays once.
pub fn tidy_words(component: &mut Component) {
    component.description.take_if(|text| is_blank(text));
    component.keywords.take_if(|words| words.is_empty());
    if let Some(words) = &mut component.keywords {
        unique_words(words);
    }
}

/// What no command writes is left out: the word that is none, the words past the twentieth and a
/// second copy, not the others.
fn drop_invalid(component: &mut Component) {
    component
        .description
        .take_if(|text| description_issue(text).is_some());
    if let Some(words) = &mut component.keywords {
        words.retain(|word| is_words(word, MAX_KEYWORD));
        unique_words(words);
        words.truncate(MAX_KEYWORDS);
    }
    component.keywords.take_if(|words| words.is_empty());
}

/// A file may hold these keys in a form no command writes. An older version did not read them at
/// all, so what cannot be a word is left out here too and the file opens as it did there.
pub(crate) fn drop_foreign_words(document: &mut Document) {
    document.components.iter_mut().for_each(drop_invalid);
    if let Some(library) = &mut document.library {
        for release in &mut library.releases {
            release.components.iter_mut().for_each(drop_invalid);
        }
    }
}

/// The same for a value of a wrong kind, which the typed reader would refuse. Says whether one was
/// there.
pub(crate) fn strip_wrong_kinds(document: &mut Value) -> bool {
    fn strip(components: Option<&mut Value>) -> bool {
        let mut stripped = false;
        for component in components
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            let Some(fields) = component.as_object_mut() else {
                continue;
            };
            if fields
                .get("description")
                .is_some_and(|value| !value.is_string())
            {
                stripped |= fields.remove("description").is_some();
            }
            match fields.get_mut("keywords") {
                Some(Value::Array(words)) => {
                    let held = words.len();
                    words.retain(Value::is_string);
                    stripped |= words.len() < held;
                }
                Some(_) => stripped |= fields.remove("keywords").is_some(),
                None => {}
            }
        }
        stripped
    }
    let mut stripped = strip(document.get_mut("components"));
    let releases = document
        .get_mut("library")
        .and_then(|library| library.get_mut("releases"))
        .and_then(Value::as_array_mut);
    for release in releases.into_iter().flatten() {
        stripped |= strip(release.get_mut("components"));
    }
    stripped
}
