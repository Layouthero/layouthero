//! V5-F05 (0.3.2): modes of a collection, the values a token has in them, and the mode a layer or a page names
//! (`tokens.modes.2`). Mirrors `modes.ts`.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::hash::BuildHasher;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::tokens::{
    ArtworkTheme, TokenModes, effective_mode_alias, parse_mode_alias, parse_typed_token_value_at,
    tier_alias_error,
};
use crate::{Document, Id, Node, Page, Token, TokenCollection, ValidationError};

pub const MAX_MODES_PER_COLLECTION: usize = 128;
/// Past the depth a document may have (`MAX_NODE_DEPTH`).
const MAX_TREE_DEPTH: usize = 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenMode {
    pub id: String,
    pub name: String,
}

/// What a token holds in a mode that is not the default one: the same three things the token holds for the default.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ModeValue {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alias: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modes: Option<TokenModes>,
}

/// Collection id to mode id.
pub type ModeMap = BTreeMap<String, String>;

impl TokenCollection {
    /// The list of its modes; empty for a collection without any.
    #[must_use]
    pub fn mode_list(&self) -> &[TokenMode] {
        self.modes.as_deref().unwrap_or_default()
    }

    /// The mode that holds the tokens' own values.
    #[must_use]
    pub fn default_mode_id(&self) -> Option<&str> {
        self.default_mode
            .as_deref()
            .or_else(|| self.mode_list().first().map(|mode| mode.id.as_str()))
    }
}

/// What holds at a place: the maps from the outermost (the page) to the layer itself, the nearest one winning.
/// Only the modes that are not the default one are in it.
#[must_use]
pub fn mode_choice<'a>(
    collections: &[TokenCollection],
    maps: impl IntoIterator<Item = &'a ModeMap>,
) -> ModeMap {
    let mut named: BTreeMap<&str, &str> = BTreeMap::new();
    for map in maps {
        for (collection, mode) in map {
            named.insert(collection, mode);
        }
    }
    let mut choice = ModeMap::new();
    for collection in collections {
        if let Some(mode) = named.get(collection.id.as_str())
            && collection.default_mode_id() != Some(*mode)
            && collection.mode_list().iter().any(|entry| entry.id == *mode)
        {
            choice.insert(collection.id.as_str().to_string(), (*mode).to_string());
        }
    }
    choice
}

/// Whether any collection of the document has modes; without one, nothing here costs anything.
#[must_use]
pub fn document_has_modes(document: &Document) -> bool {
    document
        .token_collections
        .iter()
        .any(|collection| collection.modes.is_some())
}

/// Whether the document holds modes: on a collection, as values of a token, or named by a page or a layer.
pub(crate) fn document_uses_modes(document: &Document) -> bool {
    let layers = || {
        document
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .chain(
                document
                    .components
                    .iter()
                    .flat_map(|component| component.nodes.iter()),
            )
    };
    document
        .token_collections
        .iter()
        .any(|collection| collection.modes.is_some() || collection.default_mode.is_some())
        || document
            .tokens
            .iter()
            .any(|token| !token.mode_values.is_empty())
        || document
            .manifest
            .pages
            .iter()
            .any(|page| !page.modes.is_empty())
        || layers().any(|node| !node.modes.is_empty())
}

/// The modes in force at a layer.
#[must_use]
pub fn modes_at(document: &Document, node: &Node) -> ModeMap {
    if !document_has_modes(document) {
        return ModeMap::new();
    }
    if let Some(known) = &node.modes_in_force {
        return (**known).clone();
    }
    let pages = document
        .manifest
        .pages
        .iter()
        .map(|page| (Some(&page.modes), &page.nodes));
    let components = document
        .components
        .iter()
        .map(|component| (None, &component.nodes));
    for (outermost, nodes) in pages.chain(components) {
        if nodes.iter().any(|item| item.id == node.id) {
            let find = |id: &Id| nodes.iter().find(|item| item.id == *id);
            return choice_up_the_tree(&document.token_collections, outermost, node, find);
        }
    }
    mode_choice(&document.token_collections, [&node.modes])
}

/// A copy of a layer of a component as if it stood in this layer, or on this page: the modes in force there hold
/// for it.
#[must_use]
pub fn standing_in(
    document: &Document,
    node: &Node,
    parent: Option<&Node>,
    page: Option<&Page>,
) -> Node {
    let mut copy = node.clone();
    if document_has_modes(document) {
        let outside = match (parent, page) {
            (Some(parent), _) => modes_at(document, parent),
            (None, Some(page)) => page.modes.clone(),
            (None, None) => ModeMap::new(),
        };
        copy.modes_in_force = Some(Arc::new(mode_choice(
            &document.token_collections,
            [&outside, &node.modes],
        )));
    }
    copy
}

/// The choice from the page, the ancestors and the layer, the nearest one winning.
fn choice_up_the_tree<'a>(
    collections: &[TokenCollection],
    outermost: Option<&'a ModeMap>,
    node: &'a Node,
    find: impl Fn(&Id) -> Option<&'a Node>,
) -> ModeMap {
    let mut maps = vec![&node.modes];
    let mut parent = node.parent_id.as_ref();
    // A tree is not deeper than this; a circle stops here too.
    while let Some(id) = parent
        && maps.len() <= MAX_TREE_DEPTH
        && let Some(found) = find(id)
    {
        maps.push(&found.modes);
        parent = found.parent_id.as_ref();
    }
    maps.extend(outermost);
    mode_choice(collections, maps.into_iter().rev())
}

/// The document with the modes in force written beside every page layer; borrowed when it has no modes.
#[must_use]
pub(crate) fn with_modes_in_force(document: &Document) -> Cow<'_, Document> {
    if !document_has_modes(document) {
        return Cow::Borrowed(document);
    }
    let mut out = document.clone();
    for page in &mut out.manifest.pages {
        let choices: Vec<ModeMap> = {
            let index: HashMap<&Id, &Node> =
                page.nodes.iter().map(|node| (&node.id, node)).collect();
            page.nodes
                .iter()
                .map(|node| {
                    choice_up_the_tree(&document.token_collections, Some(&page.modes), node, |id| {
                        index.get(id).copied()
                    })
                })
                .collect()
        };
        for (node, choice) in page.nodes.iter_mut().zip(choices) {
            node.modes_in_force = Some(Arc::new(choice));
        }
    }
    Cow::Owned(out)
}

/// For the copies an instance is made of: writes beside each the modes in force there, the instance's
/// place being outside them. The root copy takes the instance's own names too.
pub(crate) fn set_instance_modes(
    document: &Document,
    instance: &Node,
    clones: &mut [Node],
    root: &Id,
) {
    if let Some(copy) = clones.iter_mut().find(|node| node.id == *root) {
        copy.modes.extend(instance.modes.clone());
    }
    if !document_has_modes(document) {
        return;
    }
    let outside = modes_at(document, instance);
    let choices: Vec<ModeMap> = {
        let index: HashMap<&Id, &Node> = clones.iter().map(|node| (&node.id, node)).collect();
        clones
            .iter()
            .map(|clone| {
                choice_up_the_tree(&document.token_collections, Some(&outside), clone, |id| {
                    index.get(id).copied()
                })
            })
            .collect()
    };
    for (clone, choice) in clones.iter_mut().zip(choices) {
        clone.modes_in_force = Some(Arc::new(choice));
    }
}

/// The token as it is in the chosen modes, for one theme: the mode's theme entry, else its value or reference, else
/// what the default mode gives. The token itself where the mode says nothing.
#[must_use]
pub fn token_in_mode<'a>(
    token: &'a Token,
    choice: &ModeMap,
    theme: ArtworkTheme,
) -> Cow<'a, Token> {
    let entry = token
        .collection
        .as_ref()
        .and_then(|collection| choice.get(collection.as_str()))
        .and_then(|mode| token.mode_values.get(mode));
    let Some(entry) = entry else {
        return Cow::Borrowed(token);
    };
    if let Some(themed) = entry.modes.as_ref().and_then(|modes| modes.get(theme)) {
        let mut modes = TokenModes::default();
        match theme {
            ArtworkTheme::Light => modes.light = Some(themed.clone()),
            ArtworkTheme::Dark => modes.dark = Some(themed.clone()),
        }
        let mut chosen = token.clone();
        chosen.modes = Some(modes);
        return Cow::Owned(chosen);
    }
    if let Some(alias) = &entry.alias {
        let mut chosen = token.clone();
        chosen.alias = Some(alias.clone());
        chosen.modes = None;
        return Cow::Owned(chosen);
    }
    match &entry.value {
        Some(value) if !value.is_null() => {
            let mut chosen = token.clone();
            chosen.value = value.clone();
            chosen.alias = None;
            chosen.modes = None;
            Cow::Owned(chosen)
        }
        _ => Cow::Borrowed(token),
    }
}

fn invalid(message: String) -> ValidationError {
    ValidationError::InvalidFormat(message)
}

/// What the modes of a document must satisfy.
pub(crate) fn validate_modes(document: &Document) -> Result<(), ValidationError> {
    let collections: BTreeMap<&str, &TokenCollection> = document
        .token_collections
        .iter()
        .map(|collection| (collection.id.as_str(), collection))
        .collect();
    for collection in &document.token_collections {
        let modes = collection.mode_list();
        let name = &collection.name;
        if collection.modes.is_some() && modes.is_empty() {
            return Err(invalid(format!(
                "Token collection '{name}': a list of modes names at least one"
            )));
        }
        if modes.len() > MAX_MODES_PER_COLLECTION {
            return Err(invalid(format!(
                "Token collection '{name}' has more than {MAX_MODES_PER_COLLECTION} modes"
            )));
        }
        if !modes
            .iter()
            .all(|mode| Id::parse(&mode.id).is_ok() && !mode.name.trim().is_empty())
        {
            return Err(invalid(format!(
                "Token collection '{name}': every mode needs an id and a name"
            )));
        }
        let ids: HashSet<&str> = modes.iter().map(|mode| mode.id.as_str()).collect();
        let names: HashSet<&str> = modes.iter().map(|mode| mode.name.as_str()).collect();
        if ids.len() != modes.len() || names.len() != modes.len() {
            return Err(invalid(format!(
                "Token collection '{name}' has two modes with one id or one name"
            )));
        }
        if let Some(default) = &collection.default_mode
            && !ids.contains(default.as_str())
        {
            return Err(invalid(format!(
                "Token collection '{name}': its default mode '{default}' is not one of its modes"
            )));
        }
    }

    let tokens: BTreeMap<&str, &Token> = document
        .tokens
        .iter()
        .map(|token| (token.id.as_str(), token))
        .collect();
    for token in &document.tokens {
        let collection = token
            .collection
            .as_ref()
            .and_then(|id| collections.get(id.as_str()));
        for (mode, entry) in &token.mode_values {
            let name = &token.name;
            let Some(collection) = collection
                .filter(|collection| collection.mode_list().iter().any(|item| item.id == *mode))
            else {
                return Err(invalid(format!(
                    "Token '{name}': its collection has no mode '{mode}'"
                )));
            };
            if collection.default_mode_id() == Some(mode) {
                return Err(invalid(format!(
                    "Token '{name}': the values of the default mode are the token's own, not under '{mode}'"
                )));
            }
            mode_value_error(
                token,
                entry,
                &tokens,
                &format!("token '{name}', mode '{mode}'"),
            )?;
        }
    }

    for page in &document.manifest.pages {
        check_place(&collections, &page.name, &page.modes)?;
        check_layers(&collections, &page.nodes)?;
    }
    for component in &document.components {
        check_layers(&collections, &component.nodes)?;
    }
    mode_cycle(&document.tokens, &tokens)
}

fn check_layers(
    collections: &BTreeMap<&str, &TokenCollection>,
    nodes: &[Node],
) -> Result<(), ValidationError> {
    nodes
        .iter()
        .try_for_each(|node| check_place(collections, &node.name, &node.modes))
}

fn check_place(
    collections: &BTreeMap<&str, &TokenCollection>,
    name: &str,
    modes: &ModeMap,
) -> Result<(), ValidationError> {
    for (collection_id, mode) in modes {
        let Some(collection) = collections
            .get(collection_id.as_str())
            .filter(|collection| !collection.mode_list().is_empty())
        else {
            return Err(invalid(format!(
                "'{name}' names a mode of the collection '{collection_id}', which has no modes"
            )));
        };
        if !collection.mode_list().iter().any(|item| item.id == *mode) {
            return Err(invalid(format!(
                "'{name}': the collection '{}' has no mode '{mode}'",
                collection.name
            )));
        }
    }
    Ok(())
}

/// The reference and the values of one mode, by the rules of the token's own.
fn mode_value_error(
    token: &Token,
    entry: &ModeValue,
    tokens: &BTreeMap<&str, &Token>,
    path: &str,
) -> Result<(), ValidationError> {
    let reference = |target: &Id, at: &str| -> Result<(), ValidationError> {
        let found = tokens
            .get(target.as_str())
            .ok_or_else(|| ValidationError::UnknownAlias(target.clone()))?;
        if found.kind != token.kind {
            return Err(ValidationError::AliasTypeMismatch(token.id.clone()));
        }
        tier_alias_error(token, Some(found), target, at)
    };
    let value = |raw: &Value, at: &str| -> Result<(), ValidationError> {
        parse_typed_token_value_at(token.kind, raw, Some(at))
            .map(|_| ())
            .map_err(|message| invalid(format!("token '{}' {message}", token.name)))
    };
    if let Some(alias) = &entry.alias {
        reference(alias, path)?;
    }
    if let Some(raw) = entry.value.as_ref().filter(|raw| !raw.is_null()) {
        value(raw, &format!("{path}.value"))?;
    }
    for theme in [ArtworkTheme::Light, ArtworkTheme::Dark] {
        let Some(themed) = entry.modes.as_ref().and_then(|modes| modes.get(theme)) else {
            continue;
        };
        let at = format!("{path}.{theme:?}").to_lowercase();
        match parse_mode_alias(themed) {
            Some(alias) => reference(
                &alias.map_err(|message| {
                    invalid(format!("token '{}' ({at}): {message}", token.name))
                })?,
                &at,
            )?,
            None => value(themed, &at)?,
        }
    }
    Ok(())
}

/// A circle of references in one theme, through the references of every mode together.
fn mode_cycle(list: &[Token], tokens: &BTreeMap<&str, &Token>) -> Result<(), ValidationError> {
    if list.iter().all(|token| token.mode_values.is_empty()) {
        return Ok(());
    }
    for theme in [ArtworkTheme::Light, ArtworkTheme::Dark] {
        let next = |token: &Token| -> Vec<Id> {
            let mut targets: Vec<Id> = effective_mode_alias(token, theme).into_iter().collect();
            if let Some(collection) = &token.collection {
                for mode in token.mode_values.keys() {
                    let choice = ModeMap::from([(collection.as_str().to_string(), mode.clone())]);
                    targets.extend(effective_mode_alias(
                        &token_in_mode(token, &choice, theme),
                        theme,
                    ));
                }
            }
            targets
        };
        // Depth first without recursion: a chain of references may be as long as the list of tokens.
        let mut done: BTreeSet<Id> = BTreeSet::new();
        for start in list {
            if done.contains(&start.id) {
                continue;
            }
            let mut path: HashSet<Id> = HashSet::from([start.id.clone()]);
            let mut stack = vec![(start.id.clone(), next(start).into_iter())];
            while let Some((id, targets)) = stack.last_mut() {
                let Some(target) = targets.next() else {
                    path.remove(id);
                    done.insert(id.clone());
                    stack.pop();
                    continue;
                };
                if path.contains(&target) {
                    return Err(ValidationError::AliasCycle(target));
                }
                if let Some(token) = tokens.get(target.as_str())
                    && !done.contains(&target)
                {
                    path.insert(target.clone());
                    stack.push((target, next(token).into_iter()));
                }
            }
        }
    }
    Ok(())
}

/// Removing modes that pages or layers still name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModesInUse {
    pub modes: Vec<String>,
    pub names: Vec<String>,
    /// The published release whose layers name one. Releases are never patched, so nothing detaches them.
    pub release: Option<String>,
}

/// The first published release with a layer that `uses` says yes to, and the names of those layers.
pub fn release_using(
    document: &Document,
    uses: impl Fn(&Node) -> bool,
) -> Option<(&str, Vec<&Node>)> {
    let releases = document
        .library
        .iter()
        .flat_map(|library| &library.releases);
    releases.into_iter().find_map(|release| {
        let nodes: Vec<&Node> = release
            .components
            .iter()
            .flat_map(|component| &component.nodes)
            .filter(|node| uses(node))
            .collect();
        (!nodes.is_empty()).then_some((release.version.as_str(), nodes))
    })
}

/// Every page and layer of the document that can name a mode, as its name and its map.
fn places(document: &mut Document) -> Vec<(&str, &mut ModeMap)> {
    let mut places: Vec<(&str, &mut ModeMap)> = Vec::new();
    for page in &mut document.manifest.pages {
        places.push((&page.name, &mut page.modes));
        places.extend(
            page.nodes
                .iter_mut()
                .map(|node| (node.name.as_str(), &mut node.modes)),
        );
    }
    for component in &mut document.components {
        places.extend(
            component
                .nodes
                .iter_mut()
                .map(|node| (node.name.as_str(), &mut node.modes)),
        );
    }
    places
}

/// Takes the names of these modes of a collection off every page and layer. Without `detach` nothing is
/// changed and those that name one are returned.
///
/// # Errors
/// The modes and the places that name them.
pub fn release_modes<S: BuildHasher>(
    document: &mut Document,
    collection: &TokenCollection,
    gone: &HashSet<String, S>,
    detach: bool,
) -> Result<(), ModesInUse> {
    let id = collection.id.as_str();
    let mode_names = |used: &HashSet<String>| -> Vec<String> {
        collection
            .mode_list()
            .iter()
            .filter(|mode| used.contains(&mode.id))
            .map(|mode| mode.name.clone())
            .collect()
    };
    let names_gone = |node: &Node| node.modes.get(id).is_some_and(|mode| gone.contains(mode));
    if let Some((release, nodes)) = release_using(document, names_gone) {
        let used = nodes.iter().filter_map(|node| node.modes.get(id).cloned());
        return Err(ModesInUse {
            modes: mode_names(&used.collect()),
            names: nodes.iter().map(|node| node.name.clone()).collect(),
            release: Some(release.to_string()),
        });
    }
    let mut names = Vec::new();
    let mut used = HashSet::new();
    for (name, modes) in places(document) {
        let Some(mode) = modes.get(id).filter(|mode| gone.contains(*mode)) else {
            continue;
        };
        used.insert(mode.clone());
        names.push(name.to_string());
        if detach {
            modes.remove(id);
        }
    }
    if names.is_empty() || detach {
        return Ok(());
    }
    Err(ModesInUse {
        modes: mode_names(&used),
        names,
        release: None,
    })
}

fn own_values(token: &Token) -> ModeValue {
    ModeValue {
        value: Some(token.value.clone()).filter(|value| !value.is_null()),
        alias: token.alias.clone(),
        modes: token.modes.clone(),
    }
}

/// What a mode shows, written so that it no longer leans on the default for anything.
fn complete(entry: &ModeValue, own: &ModeValue) -> ModeValue {
    if entry.alias.is_some() || entry.value.as_ref().is_some_and(|value| !value.is_null()) {
        return entry.clone();
    }
    let mut modes = own.modes.clone().unwrap_or_default();
    if let Some(over) = &entry.modes {
        if over.light.is_some() {
            modes.light.clone_from(&over.light);
        }
        if over.dark.is_some() {
            modes.dark.clone_from(&over.dark);
        }
    }
    ModeValue {
        value: own.value.clone(),
        alias: own.alias.clone(),
        modes: Some(modes).filter(|modes| !modes.is_empty()),
    }
}

/// Makes the values of `next` the token's own, and keeps what every other of `modes` shows.
fn change_token_default(token: &mut Token, previous: &str, next: &str, modes: &[String]) {
    // Nothing of its own in the new default: the two look the same, and so does what follows the default.
    let Some(entry) = token.mode_values.get(next).cloned() else {
        return;
    };
    let own = own_values(token);
    let mut values = BTreeMap::new();
    for mode in modes.iter().filter(|mode| *mode != next) {
        let held = token.mode_values.get(mode).filter(|_| mode != previous);
        values.insert(
            mode.clone(),
            held.map_or_else(|| own.clone(), |held| complete(held, &own)),
        );
    }
    let whole = complete(&entry, &own);
    if let Some(value) = whole.value {
        token.value = value;
    }
    token.alias = whole.alias;
    token.modes = whole.modes.filter(|modes| !modes.is_empty());
    token.mode_values = values;
}

/// A new list of modes, or another default, for a collection that is not in `document` at the moment. Every
/// mode that stays shows what it showed. The default stays the same mode unless it is changed or removed.
///
/// # Errors
/// The modes that are still named, unless `detach`.
pub fn change_modes(
    document: &mut Document,
    collection: &mut TokenCollection,
    modes: Option<Option<&[TokenMode]>>,
    default_mode: Option<Option<&str>>,
    detach: bool,
) -> Result<(), ModesInUse> {
    let before: Vec<String> = collection
        .mode_list()
        .iter()
        .map(|mode| mode.id.clone())
        .collect();
    let previous = collection.default_mode_id().map(str::to_string);
    let modes: Vec<TokenMode> = match modes {
        None => collection.mode_list().to_vec(),
        Some(list) => list.unwrap_or_default().to_vec(),
    };
    let kept: HashSet<&str> = modes.iter().map(|mode| mode.id.as_str()).collect();
    let next = default_mode
        .flatten()
        .map(str::to_string)
        .or_else(|| previous.clone().filter(|mode| kept.contains(mode.as_str())))
        .or_else(|| modes.first().map(|mode| mode.id.clone()));
    let gone: HashSet<String> = before
        .iter()
        .filter(|mode| !kept.contains(mode.as_str()))
        .cloned()
        .collect();
    release_modes(document, collection, &gone, detach)?;

    let mut all = before.clone();
    all.extend(
        modes
            .iter()
            .map(|mode| mode.id.clone())
            .filter(|id| !before.contains(id)),
    );
    for token in &mut document.tokens {
        if token.collection.as_ref() != Some(&collection.id) {
            continue;
        }
        // A default that is not among the modes is refused by the check of the document.
        if let (Some(previous), Some(next)) = (&previous, &next)
            && previous != next
            && kept.contains(next.as_str())
        {
            change_token_default(token, previous, next, &all);
        }
        token.mode_values.retain(|mode, _| !gone.contains(mode));
    }

    if modes.is_empty() {
        collection.modes = None;
        collection.default_mode = None;
        return Ok(());
    }
    collection.default_mode =
        next.filter(|next| modes.first().is_none_or(|first| first.id != *next));
    collection.modes = Some(modes);
    Ok(())
}

/// The values of the modes for a token that goes to another collection: each under the mode of the same name.
///
/// # Errors
/// The names of the modes that have no such place there.
pub fn mode_values_in(
    token: &Token,
    from: Option<&TokenCollection>,
    to: Option<&TokenCollection>,
) -> Result<BTreeMap<String, ModeValue>, Vec<String>> {
    let mut values = BTreeMap::new();
    let mut missing = Vec::new();
    for (mode, entry) in &token.mode_values {
        let name = from
            .and_then(|from| from.mode_list().iter().find(|item| item.id == *mode))
            .map_or(mode.as_str(), |item| item.name.as_str());
        let found = to.and_then(|to| {
            let item = to.mode_list().iter().find(|item| item.name == name)?;
            (to.default_mode_id() != Some(&item.id)).then_some(item)
        });
        match found {
            Some(item) => {
                values.insert(item.id.clone(), entry.clone());
            }
            None => missing.push(name.to_string()),
        }
    }
    if missing.is_empty() {
        Ok(values)
    } else {
        Err(missing)
    }
}
