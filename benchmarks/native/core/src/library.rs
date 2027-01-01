//! Library duplicate search (DS10). Read-only: never merges components.

use crate::component_properties::{property_key, property_value_issue};
use crate::component_sets::{
    ComponentSet, components_in_use, set_of_component, sets_for_instance, variant_switch,
};
use crate::{Component, Document, Id, Node};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Property-contract fingerprint for one component.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryContractFingerprint {
    pub component_id: String,
    pub name: String,
    pub contract_hash: String,
}

/// One member of a visual-duplicate group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryDuplicateMember {
    pub component_id: String,
    pub name: String,
    pub contract_hash: String,
    /// `match` when this contract equals the group's majority contract.
    pub contract: String,
}

/// Components that share a template subtree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryDuplicateHit {
    pub visual_hash: String,
    pub status: String,
    pub warning: Option<String>,
    pub members: Vec<LibraryDuplicateMember>,
}

/// Pair refused because only the names were similar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RejectedNameMatch {
    pub left_id: String,
    pub right_id: String,
    pub normalized_name: String,
    pub reason: String,
}

/// Deprecation notice. A missing replacement does not remove instances.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentDeprecation {
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replacement_id: Option<Id>,
    pub date: String,
}

/// Suggested component for a new selection. Deprecated sources with a replacement
/// are suggested and are not swapped automatically.
#[must_use]
pub fn suggest_component_selection(
    components: &[Component],
    component_id: &Id,
) -> Option<(String, bool)> {
    let component = components.iter().find(|entry| &entry.id == component_id)?;
    let Some(deprecation) = &component.deprecation else {
        return Some((component.id.as_str().to_string(), false));
    };
    let suggested = deprecation
        .replacement_id
        .as_ref()
        .map(|id| id.as_str().to_string())
        .unwrap_or_else(|| component.id.as_str().to_string());
    Some((suggested, true))
}

/// Old field name and its destination. `None` drops the field on purpose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FieldMapEntry {
    pub from: String,
    pub to: Option<String>,
}

/// Migrate instances onto `target_id`. An unresolved override blocks the whole batch.
pub fn migrate_instances(
    document: &mut Document,
    instance_ids: &[Id],
    target_id: &Id,
    field_map: &[FieldMapEntry],
    confirm: bool,
) -> Result<(), String> {
    let allowed: Vec<crate::components::ComponentProperty> = document
        .components
        .iter()
        .find(|component| &component.id == target_id)
        .ok_or_else(|| format!("target component {} not found", target_id.as_str()))?
        .properties
        .clone()
        .unwrap_or_default();
    let mut rewritten = Vec::new();
    let mut switched = Vec::new();
    let mut conflicts = Vec::new();
    for instance_id in instance_ids {
        let node = document
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .find(|node| &node.id == instance_id)
            .ok_or_else(|| format!("instance {} not found", instance_id.as_str()))?;
        if node.kind != crate::NodeKind::Instance {
            return Err(format!(
                "node {} is not a component instance",
                instance_id.as_str()
            ));
        }
        // Another variant of the same set: the rules of a switch, after what the field map says.
        if let Some(set) = shared_set(document, node, target_id) {
            match switched_instance(document, node, &set, target_id, field_map) {
                Ok(moved) => switched.push(moved),
                Err(issue) => conflicts.push(format!("{} slot: {issue}", instance_id.as_str())),
            }
            continue;
        }
        // The properties the values were set on, to find them again by name and kind.
        let held = document
            .components
            .iter()
            .find(|component| Some(&component.id) == node.component_ref.as_ref())
            .and_then(|component| component.properties.as_deref())
            .unwrap_or_default();
        let mut next = std::collections::BTreeMap::new();
        for (destination, value) in &map_fields(&node.overrides, field_map) {
            let destination = destination.clone();
            let target = allowed
                .iter()
                .find(|prop| property_key(prop) == destination)
                .or_else(|| {
                    let from = held.iter().find(|prop| property_key(prop) == destination)?;
                    allowed
                        .iter()
                        .find(|prop| prop.name == from.name && prop.prop_type == from.prop_type)
                });
            match target {
                Some(prop)
                    if property_value_issue(prop, value, Some(&document.tokens)).is_none() =>
                {
                    next.insert(property_key(prop).to_string(), value.clone());
                }
                Some(_) => conflicts.push(format!(
                    "{} {destination}: value type does not match the target property",
                    instance_id.as_str()
                )),
                None => conflicts.push(format!(
                    "{} override.{destination}: not supported by the target",
                    instance_id.as_str()
                )),
            }
        }
        rewritten.push((instance_id.clone(), next));
    }
    if !conflicts.is_empty() {
        return Err(format!(
            "Unresolved migration conflict blocks the batch: {}",
            conflicts.join("; ")
        ));
    }
    if !confirm {
        return Err(format!(
            "Migration of {} instances requires collective confirmation",
            rewritten.len() + switched.len()
        ));
    }
    // Only the axes the new component has keep their variable.
    let axes: Vec<String> = document
        .components
        .iter()
        .find(|component| component.id == *target_id)
        .and_then(|component| component.variant_axes.as_ref())
        .map_or_else(Vec::new, |axes| {
            axes.iter().map(|axis| axis.name.clone()).collect()
        });
    for (instance_id, overrides) in rewritten {
        let node = document
            .manifest
            .pages
            .iter_mut()
            .flat_map(|page| page.nodes.iter_mut())
            .find(|node| node.id == instance_id)
            .ok_or_else(|| format!("instance {} not found", instance_id.as_str()))?;
        node.component_ref = Some(target_id.clone());
        node.overrides = overrides;
        node.variant_tokens.retain(|name, _| axes.contains(name));
    }
    for moved in switched {
        replace_page_node(document, moved)?;
    }
    Ok(())
}

/// Puts `next` where the page layer with its id stands.
fn replace_page_node(document: &mut Document, next: Node) -> Result<(), String> {
    let node = document
        .manifest
        .pages
        .iter_mut()
        .flat_map(|page| page.nodes.iter_mut())
        .find(|node| node.id == next.id)
        .ok_or_else(|| format!("instance {} not found", next.id.as_str()))?;
    *node = next;
    Ok(())
}

/// The instance on the other variant, or why its content cannot go there.
fn switched_instance(
    document: &Document,
    node: &Node,
    set: &ComponentSet,
    target_id: &Id,
    field_map: &[FieldMapEntry],
) -> Result<Node, String> {
    let components = components_in_use(document);
    let to = components
        .iter()
        .find(|component| &component.id == target_id)
        .ok_or_else(|| format!("target component {} not found", target_id.as_str()))?;
    let mut draft = node.clone();
    draft.overrides = map_fields(&node.overrides, field_map);
    // The caller rekeys the content itself (see `carry_migrated` in the commands).
    variant_switch(document, &components, &draft, set, to).map(|switched| switched.node)
}

/// The values of an instance under the names the field map gives them; a dropped field is gone.
fn map_fields(
    overrides: &BTreeMap<String, Value>,
    field_map: &[FieldMapEntry],
) -> BTreeMap<String, Value> {
    overrides
        .iter()
        .filter_map(
            |(key, value)| match field_map.iter().find(|entry| &entry.from == key) {
                Some(entry) => entry.to.clone().map(|to| (to, value.clone())),
                None => Some((key.clone(), value.clone())),
            },
        )
        .collect()
}

/// The set in which the instance's component and the target are both variants.
fn shared_set(document: &Document, node: &Node, target_id: &Id) -> Option<ComponentSet> {
    let from = node.component_ref.as_ref()?;
    let sets = sets_for_instance(document, from);
    let (set, _) = set_of_component(&sets, from)?;
    set.members
        .iter()
        .any(|member| &member.component_id == target_id)
        .then(|| set.clone())
}

fn variant_key(combination: &std::collections::BTreeMap<String, String>) -> String {
    combination
        .iter()
        .map(|(key, value)| format!("{key}={value}"))
        .collect::<Vec<_>>()
        .join("&")
}

/// Record a code-contract comparison. `None` marks the check unverified and keeps the last mapping.
pub fn record_code_consistency(
    document: &mut Document,
    code_contracts: Option<&Value>,
) -> Result<(), String> {
    let previous = document
        .library
        .as_ref()
        .and_then(|library| library.code_consistency.as_ref())
        .and_then(|state| state.last_mapping.clone());
    let Some(code_contracts) = code_contracts else {
        document
            .library
            .get_or_insert_with(DocumentLibrary::default)
            .code_consistency = Some(CodeConsistencyState {
            verified: false,
            last_mapping: previous,
        });
        return Ok(());
    };
    let contracts = code_contracts
        .as_array()
        .ok_or_else(|| "code_contracts must be an array".to_string())?;
    let release = {
        let library = document.library.as_ref().ok_or_else(|| {
            "publish a library release before checking code consistency".to_string()
        })?;
        let found = if let Some(pin) = &library.pin {
            library
                .releases
                .iter()
                .find(|release| &release.version == pin)
        } else {
            library.releases.last()
        };
        found.cloned().ok_or_else(|| {
            "publish a library release before checking code consistency".to_string()
        })?
    };
    let mut rows = Vec::new();
    for contract in contracts {
        let component_id = contract
            .get("component_id")
            .and_then(Value::as_str)
            .unwrap_or("");
        let Some(component) = release
            .components
            .iter()
            .find(|component| component.id.as_str() == component_id)
        else {
            continue;
        };
        let code_keys: Vec<String> = contract
            .get("variants")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|variant| {
                let map = variant.as_object()?;
                let mut pairs: Vec<(String, String)> = map
                    .iter()
                    .filter_map(|(key, value)| Some((key.clone(), value.as_str()?.to_string())))
                    .collect();
                pairs.sort();
                Some(
                    pairs
                        .into_iter()
                        .map(|(key, value)| format!("{key}={value}"))
                        .collect::<Vec<_>>()
                        .join("&"),
                )
            })
            .collect();
        let mut missing = Vec::new();
        let mut missing_keys = Vec::new();
        for variant in component.variants.iter().flatten() {
            let key = variant_key(&variant.combination);
            if !code_keys.iter().any(|code| code == &key) {
                missing.push(Value::Object(
                    variant
                        .combination
                        .iter()
                        .map(|(k, v)| (k.clone(), Value::String(v.clone())))
                        .collect(),
                ));
                missing_keys.push(key);
            }
        }
        let mut threatened = Vec::new();
        for page in &document.manifest.pages {
            for node in &page.nodes {
                if node.kind != crate::NodeKind::Instance
                    || node.component_ref.as_ref().map(|id| id.as_str()) != Some(component_id)
                {
                    continue;
                }
                let key = node.variant.as_ref().map(variant_key).unwrap_or_default();
                if missing_keys.iter().any(|missing| missing == &key) {
                    threatened.push(node.id.as_str().to_string());
                }
            }
        }
        threatened.sort();
        rows.push(serde_json::json!({
            "component_id": component_id,
            "missing_in_code": missing,
            "threatened_instance_ids": threatened,
        }));
    }
    let mapping = serde_json::json!({
        "library_version": release.version,
        "library_hash": release.content_hash,
        "components": rows,
    });
    document
        .library
        .get_or_insert_with(DocumentLibrary::default)
        .code_consistency = Some(CodeConsistencyState {
        verified: true,
        last_mapping: Some(mapping),
    });
    Ok(())
}

/// One component row inside a release manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryReleaseComponentRecord {
    pub id: String,
    pub name: String,
    pub contract_hash: String,
    pub content_hash: String,
}

/// Contract diff against the previous release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryContractChange {
    pub component_id: String,
    pub change: String,
    pub previous_contract_hash: Option<String>,
    pub contract_hash: Option<String>,
}

/// Manifest stored with an immutable release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryReleaseManifest {
    pub version: String,
    pub content_hash: String,
    pub components: Vec<LibraryReleaseComponentRecord>,
    pub contract_changes: Vec<LibraryContractChange>,
}

/// Immutable snapshot of the library at publication.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LibraryRelease {
    pub version: String,
    pub content_hash: String,
    pub manifest: LibraryReleaseManifest,
    pub components: Vec<Component>,
    /// The sets of variants among these components (`components.sets.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub component_sets: Vec<ComponentSet>,
    /// The SHA-256 of the pictures that move among those these components carry.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub animated_pictures: Vec<String>,
}

/// Releases published into a document and the optional pin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct DocumentLibrary {
    pub releases: Vec<LibraryRelease>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    /// Last code-contract comparison (DS15). Absent until a check is recorded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_consistency: Option<CodeConsistencyState>,
}

/// Stored result of comparing a library release with repository contracts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct CodeConsistencyState {
    pub verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_mapping: Option<Value>,
}

/// Hit set for a duplicate search.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryDuplicateReport {
    pub auto_merged: bool,
    pub hits: Vec<LibraryDuplicateHit>,
    pub rejected_name_matches: Vec<RejectedNameMatch>,
}

const SHA256_K: [u32; 64] = [
    0x428a2f98,
    0x7137_4491,
    0xb5c0_fbcf,
    0xe9b5_dba5,
    0x3956_c25b,
    0x59f1_11f1,
    0x923f_82a4,
    0xab1c_5ed5,
    0xd807_aa98,
    0x1283_5b01,
    0x2431_85be,
    0x550c_7dc3,
    0x72be_5d74,
    0x80de_b1fe,
    0x9bdc_06a7,
    0xc19b_f174,
    0xe49b_69c1,
    0xefbe_4786,
    0x0fc1_9dc6,
    0x240c_a1cc,
    0x2de9_2c6f,
    0x4a74_84aa,
    0x5cb0_a9dc,
    0x76f9_88da,
    0x983e_5152,
    0xa831_c66d,
    0xb003_27c8,
    0xbf59_7fc7,
    0xc6e0_0bf3,
    0xd5a7_9147,
    0x06ca_6351,
    0x1429_2967,
    0x27b7_0a85,
    0x2e1b_2138,
    0x4d2c_6dfc,
    0x5338_0d13,
    0x650a_7354,
    0x766a_0abb,
    0x81c2_c92e,
    0x9272_2c85,
    0xa2bf_e8a1,
    0xa81a_664b,
    0xc24b_8b70,
    0xc76c_51a3,
    0xd192_e819,
    0xd699_0624,
    0xf40e_3585,
    0x106a_a070,
    0x19a4_c116,
    0x1e37_6c08,
    0x2748_774c,
    0x34b0_bcb5,
    0x391c_0cb3,
    0x4ed8_aa4a,
    0x5b9c_ca4f,
    0x682e_6ff3,
    0x748f_82ee,
    0x78a5_636f,
    0x84c8_7814,
    0x8cc7_0208,
    0x90be_fffa,
    0xa450_6ceb,
    0xbef9_a3f7,
    0xc671_78f2,
];

/// SHA-256 hex digest of `data`.
#[must_use]
pub fn sha256_hex(data: &[u8]) -> String {
    let bit_len = (data.len() as u64).saturating_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() + 8) % 64 != 0 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut state = [
        0x6a09_e667_u32,
        0xbb67_ae85,
        0x3c6e_f372,
        0xa54f_f53a,
        0x510e_527f,
        0x9b05_688c,
        0x1f83_d9ab,
        0x5be0_cd19,
    ];
    let mut w = [0_u32; 64];
    for chunk in padded.chunks_exact(64) {
        for (index, bytes) in chunk.chunks_exact(4).enumerate() {
            w[index] = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        }
        for index in 16..64 {
            let s0 = w[index - 15].rotate_right(7)
                ^ w[index - 15].rotate_right(18)
                ^ (w[index - 15] >> 3);
            let s1 = w[index - 2].rotate_right(17)
                ^ w[index - 2].rotate_right(19)
                ^ (w[index - 2] >> 10);
            w[index] = w[index - 16]
                .wrapping_add(s0)
                .wrapping_add(w[index - 7])
                .wrapping_add(s1);
        }
        let mut a = state[0];
        let mut b = state[1];
        let mut c = state[2];
        let mut d = state[3];
        let mut e = state[4];
        let mut f = state[5];
        let mut g = state[6];
        let mut h = state[7];
        for index in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[index])
                .wrapping_add(w[index]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }
    state.iter().map(|word| format!("{word:08x}")).collect()
}

fn canonical(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(flag) => {
            if *flag {
                "true".to_string()
            } else {
                "false".to_string()
            }
        }
        Value::Number(number) => number.to_string(),
        Value::String(text) => serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_string()),
        Value::Array(items) => {
            let inner = items.iter().map(canonical).collect::<Vec<_>>().join(",");
            format!("[{inner}]")
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let inner = keys
                .into_iter()
                .map(|key| {
                    let encoded = serde_json::to_string(key).unwrap_or_else(|_| "\"\"".to_string());
                    let child = map
                        .get(key)
                        .map(canonical)
                        .unwrap_or_else(|| "null".to_string());
                    format!("{encoded}:{child}")
                })
                .collect::<Vec<_>>()
                .join(",");
            format!("{{{inner}}}")
        }
    }
}

fn hash_value(value: &Value) -> String {
    sha256_hex(canonical(value).as_bytes())
}

fn visual_node(nodes: &[Node], node: &Node) -> Value {
    let children: Vec<Value> = node
        .children
        .iter()
        .map(|child| {
            nodes
                .iter()
                .find(|candidate| candidate.id == *child)
                .map(|next| visual_node(nodes, next))
                .unwrap_or(Value::Null)
        })
        .collect();
    serde_json::json!({
        "kind": node.kind,
        "visible": node.visible,
        "geometry": node.geometry,
        "layout": node.layout,
        "paint": node.paint,
        "size_mode": [node.size_mode.0, node.size_mode.1],
        "text": node.text,
        "component_ref": node.component_ref.as_ref().map(Id::as_str),
        "children": children,
    })
}

/// Appearance of the template subtree. Node ids and the component name are excluded.
#[must_use]
pub fn component_visual_hash(component: &Component) -> String {
    let Some(root) = component
        .nodes
        .iter()
        .find(|node| node.id == component.root_node_id)
    else {
        return hash_value(&Value::Null);
    };
    hash_value(&visual_node(&component.nodes, root))
}

/// Property contract. Node ids are excluded.
#[must_use]
pub fn component_contract_hash(component: &Component) -> String {
    let mut properties: Vec<Value> = component
        .properties
        .iter()
        .flatten()
        .map(|prop| {
            let mut entry = serde_json::json!({
                "name": prop.name,
                "type": prop.prop_type,
                "default": prop.default,
                "options": prop.options.clone().unwrap_or_default(),
                "target": prop.target,
            });
            // Added later: named only where they are there, so that an older contract keeps its
            // hash.
            if let Some(id) = &prop.id {
                entry["id"] = serde_json::json!(id);
            }
            if let Some(targets) = &prop.targets {
                let mut targets = targets.clone();
                targets.sort();
                entry["targets"] = serde_json::json!(targets);
            }
            if let Some(preferred) = &prop.preferred {
                entry["preferred"] = serde_json::json!(preferred);
            }
            entry
        })
        .collect();
    properties.sort_by(|left, right| canonical(left).cmp(&canonical(right)));
    let mut axes: Vec<Value> = component
        .variant_axes
        .iter()
        .flatten()
        .map(|axis| {
            let mut values = axis.values.clone();
            values.sort();
            let mut entry = serde_json::json!({
                "name": axis.name,
                "values": values,
                "default_value": axis.default_value,
            });
            if let Some(on) = &axis.switch_on {
                entry["switch_on"] = serde_json::json!(on);
            }
            entry
        })
        .collect();
    axes.sort_by(|left, right| canonical(left).cmp(&canonical(right)));
    let mut variants: Vec<String> = component
        .variants
        .iter()
        .flatten()
        .map(|variant| {
            variant
                .combination
                .iter()
                .map(|(key, value)| format!("{key}={value}"))
                .collect::<Vec<_>>()
                .join("&")
        })
        .collect();
    variants.sort();
    let mut whitelist = component.overrides_whitelist.clone();
    whitelist.sort();
    let mut slots: Vec<Value> = component
        .slots
        .iter()
        .flatten()
        .map(|slot| {
            let mut kinds: Vec<String> = slot
                .allowed_kinds
                .iter()
                .map(|kind| format!("{kind:?}").to_lowercase())
                .collect();
            kinds.sort();
            let mut allowed: Vec<String> = slot
                .allowed_components
                .iter()
                .flatten()
                .map(|id| id.as_str().to_string())
                .collect();
            allowed.sort();
            let mut entry = serde_json::json!({
                "name": slot.name,
                "allowed_kinds": kinds,
                "allowed_components": allowed,
                "min": slot.min,
                "max": slot.max,
            });
            if let Some(id) = &slot.id {
                entry["id"] = serde_json::json!(id);
            }
            if let Some(description) = &slot.description {
                entry["description"] = serde_json::json!(description);
            }
            if let Some(preferred) = &slot.preferred {
                entry["preferred"] =
                    serde_json::json!(preferred.iter().map(Id::as_str).collect::<Vec<_>>());
            }
            entry
        })
        .collect();
    slots.sort_by(|left, right| canonical(left).cmp(&canonical(right)));
    let mut contract = serde_json::json!({
        "properties": properties,
        "variant_axes": axes,
        "variants": variants,
        "overrides_whitelist": whitelist,
        "slots": slots,
    });
    if let Some(shown) = component
        .nested_properties
        .as_ref()
        .filter(|list| !list.is_empty())
    {
        contract["nested_properties"] = serde_json::json!(shown);
    }
    // Named only where there are some, so an older contract keeps its hash.
    if !component.locked_overrides.is_empty() {
        let mut locked = component.locked_overrides.clone();
        locked.sort();
        contract["locked_overrides"] = serde_json::json!(locked);
    }
    hash_value(&contract)
}

const NAME_NOISE: [&str; 4] = ["copy", "kopia", "dup", "duplicate"];

/// Names that look alike after stripping copy suffixes and digits.
#[must_use]
pub fn normalize_component_name(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .map(|ch| if ch.is_ascii_digit() { ' ' } else { ch })
        .collect::<String>()
        .split(|ch: char| !ch.is_ascii_alphabetic())
        .filter(|part| !part.is_empty() && !NAME_NOISE.contains(part))
        .collect::<Vec<_>>()
        .join(" ")
}

fn majority_contract<'a>(members: &[&'a Component]) -> String {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for component in members {
        let hash = component_contract_hash(component);
        *counts.entry(hash).or_insert(0) += 1;
    }
    counts
        .into_iter()
        .max_by(|left, right| left.1.cmp(&right.1).then_with(|| right.0.cmp(&left.0)))
        .map(|(hash, _)| hash)
        .unwrap_or_default()
}

/// Group matching subtrees. Similar names are reported and never merged.
#[must_use]
pub fn find_library_duplicates(components: &[Component]) -> LibraryDuplicateReport {
    let mut by_visual: BTreeMap<String, Vec<&Component>> = BTreeMap::new();
    for component in components {
        by_visual
            .entry(component_visual_hash(component))
            .or_default()
            .push(component);
    }
    let mut hits = Vec::new();
    for (visual_hash, members) in &by_visual {
        if members.len() < 2 {
            continue;
        }
        let mut hashes: Vec<String> = members.iter().map(|c| component_contract_hash(c)).collect();
        hashes.sort();
        hashes.dedup();
        let uniform = hashes.len() == 1;
        let baseline = majority_contract(members);
        let warning = if uniform {
            None
        } else {
            Some(format!(
                "visual subtree matches but property contracts differ ({})",
                hashes.join(", ")
            ))
        };
        hits.push(LibraryDuplicateHit {
            visual_hash: visual_hash.clone(),
            status: if uniform {
                "match".to_string()
            } else {
                "warning".to_string()
            },
            warning,
            members: members
                .iter()
                .map(|component| {
                    let contract_hash = component_contract_hash(component);
                    let contract = if contract_hash == baseline {
                        "match"
                    } else {
                        "differs"
                    };
                    LibraryDuplicateMember {
                        component_id: component.id.as_str().to_string(),
                        name: component.name.clone(),
                        contract_hash,
                        contract: contract.to_string(),
                    }
                })
                .collect(),
        });
    }
    let mut rejected = Vec::new();
    for (left_index, left) in components.iter().enumerate() {
        for right in components.iter().skip(left_index + 1) {
            let normalized = normalize_component_name(&left.name);
            if normalized.is_empty() || normalized != normalize_component_name(&right.name) {
                continue;
            }
            if component_visual_hash(left) == component_visual_hash(right) {
                continue;
            }
            rejected.push(RejectedNameMatch {
                left_id: left.id.as_str().to_string(),
                right_id: right.id.as_str().to_string(),
                normalized_name: normalized,
                reason: "similar name is not a subtree match".to_string(),
            });
        }
    }
    LibraryDuplicateReport {
        auto_merged: false,
        hits,
        rejected_name_matches: rejected,
    }
}

fn version_ok(version: &str) -> bool {
    let mut chars = version.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphanumeric() || version.len() > 32 {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-')
}

fn component_content_hash(component: &Component) -> String {
    hash_value(&serde_json::to_value(component).unwrap_or(Value::Null))
}

/// A release without sets hashes as releases did before there were any.
fn library_content_hash(components: &[Component], sets: &[ComponentSet]) -> String {
    let components = serde_json::to_value(components).unwrap_or(Value::Null);
    if sets.is_empty() {
        return hash_value(&components);
    }
    hash_value(&serde_json::json!({ "components": components, "component_sets": sets }))
}

/// The `asset_ref` values a release's components name anywhere inside them.
fn release_picture_refs(components: &[Component]) -> std::collections::BTreeSet<String> {
    fn walk(value: &Value, refs: &mut std::collections::BTreeSet<String>) {
        match value {
            Value::Object(map) => {
                for (key, child) in map {
                    if key == "asset_ref" || key.ends_with(".asset_ref") {
                        if let Some(text) = child.as_str() {
                            if !text.is_empty() {
                                refs.insert(text.to_string());
                            }
                        }
                    } else {
                        walk(child, refs);
                    }
                }
            }
            Value::Array(items) => items.iter().for_each(|item| walk(item, refs)),
            _ => {}
        }
    }
    let mut refs = std::collections::BTreeSet::new();
    for component in components {
        if let Ok(value) = serde_json::to_value(component) {
            walk(&value, &mut refs);
        }
    }
    refs
}

fn create_release(
    version: &str,
    components: &[Component],
    previous: Option<&LibraryRelease>,
    sets: &[ComponentSet],
    animated: &[String],
) -> LibraryRelease {
    let snapshot = components.to_vec();
    let records: Vec<LibraryReleaseComponentRecord> = snapshot
        .iter()
        .map(|component| LibraryReleaseComponentRecord {
            id: component.id.as_str().to_string(),
            name: component.name.clone(),
            contract_hash: component_contract_hash(component),
            content_hash: component_content_hash(component),
        })
        .collect();
    let pictures = if animated.is_empty() {
        std::collections::BTreeSet::new()
    } else {
        release_picture_refs(&snapshot)
    };
    let carried = animated
        .iter()
        .filter(|entry| pictures.contains(*entry))
        .cloned()
        .collect::<Vec<_>>();
    let content_hash = library_content_hash(&snapshot, sets);
    let mut contract_changes = Vec::new();
    if let Some(previous) = previous {
        let next_ids: Vec<&str> = records.iter().map(|record| record.id.as_str()).collect();
        for record in &records {
            match previous
                .manifest
                .components
                .iter()
                .find(|prior| prior.id == record.id)
            {
                None => contract_changes.push(LibraryContractChange {
                    component_id: record.id.clone(),
                    change: "added".to_string(),
                    previous_contract_hash: None,
                    contract_hash: Some(record.contract_hash.clone()),
                }),
                Some(prior) if prior.contract_hash != record.contract_hash => {
                    contract_changes.push(LibraryContractChange {
                        component_id: record.id.clone(),
                        change: "changed".to_string(),
                        previous_contract_hash: Some(prior.contract_hash.clone()),
                        contract_hash: Some(record.contract_hash.clone()),
                    });
                }
                Some(_) => {}
            }
        }
        for prior in &previous.manifest.components {
            if !next_ids.contains(&prior.id.as_str()) {
                contract_changes.push(LibraryContractChange {
                    component_id: prior.id.clone(),
                    change: "removed".to_string(),
                    previous_contract_hash: Some(prior.contract_hash.clone()),
                    contract_hash: None,
                });
            }
        }
    }
    LibraryRelease {
        version: version.to_string(),
        content_hash,
        manifest: LibraryReleaseManifest {
            version: version.to_string(),
            content_hash: String::new(),
            components: records,
            contract_changes,
        },
        components: snapshot,
        component_sets: sets.to_vec(),
        animated_pictures: carried,
    }
}

/// Publish an immutable release. A second payload for the same version is rejected.
pub fn publish_library_release(document: &mut Document, version: &str) -> Result<String, String> {
    if !version_ok(version) {
        return Err(format!("invalid library version {version}"));
    }
    // A published library holds no internal links, so the hash is of the stripped snapshot.
    let mut snapshot = document.components.clone();
    for component in &mut snapshot {
        let _ = crate::links::without_site_links_in_component(component, &|target| {
            !crate::links::is_site_target(target)
        });
    }
    let content_hash = library_content_hash(&snapshot, &document.component_sets);
    if let Some(existing) = document.library.as_ref().and_then(|library| {
        library
            .releases
            .iter()
            .find(|release| release.version == version)
    }) {
        if existing.content_hash != content_hash {
            return Err(format!(
                "Release {version} rejects a second content under the same version"
            ));
        }
        return Err(format!("Release {version} is already published"));
    }
    let mut release = create_release(
        version,
        &snapshot,
        document
            .library
            .as_ref()
            .and_then(|library| library.releases.last())
            .cloned()
            .as_ref(),
        &document.component_sets,
        document.animated_pictures.as_deref().unwrap_or_default(),
    );
    release.manifest.content_hash = release.content_hash.clone();
    let published = release.content_hash.clone();
    document
        .library
        .get_or_insert_with(DocumentLibrary::default)
        .releases
        .push(release);
    Ok(published)
}

/// Pin the project to a published version. `None` clears the pin.
pub fn pin_library_release(document: &mut Document, version: Option<&str>) -> Result<(), String> {
    match version {
        None => {
            if let Some(library) = document.library.as_mut() {
                library.pin = None;
            }
            Ok(())
        }
        Some(version) => {
            let published = document.library.as_ref().is_some_and(|library| {
                library
                    .releases
                    .iter()
                    .any(|release| release.version == version)
            });
            if !published {
                return Err(format!("Library release {version} is not published"));
            }
            document
                .library
                .get_or_insert_with(DocumentLibrary::default)
                .pin = Some(version.to_string());
            Ok(())
        }
    }
}

/// Components reproduced by the pin. Unpinned documents return the live library.
#[must_use]
pub fn resolve_pinned_library(document: &Document) -> (bool, Vec<Component>) {
    let Some(pin) = document
        .library
        .as_ref()
        .and_then(|library| library.pin.clone())
    else {
        return (false, document.components.clone());
    };
    let Some(release) = document.library.as_ref().and_then(|library| {
        library
            .releases
            .iter()
            .find(|release| release.version == pin)
    }) else {
        return (false, Vec::new());
    };
    (true, release.components.clone())
}

#[cfg(test)]
mod tests {
    use super::{find_library_duplicates, sha256_hex};
    use crate::{
        Component, Geometry, Id, Layout, Node, NodeKind, PINNED_FONT_ID, Paint, SizeMode, TextBody,
    };
    use serde_json::json;

    #[test]
    fn sha256_matches_empty_and_abc() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    fn node(id: &str, kind: NodeKind, parent: Option<&str>) -> Node {
        Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: std::collections::BTreeMap::new(),
            id: Id::parse(id).unwrap(),
            kind,
            name: id.to_string(),
            parent_id: parent.map(|value| Id::parse(value).unwrap()),
            children: Vec::new(),
            visible: true,
            locked: false,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 200.0,
                height: 80.0,
                rotation: 0.0,
            },
            layout: Layout::None,
            size_mode: (SizeMode::Fixed, SizeMode::Fixed),
            min: (0.0, 0.0),
            max: (10000.0, 10000.0),
            paint: Paint::Solid {
                r: 255,
                g: 255,
                b: 255,
                a: 255,
            },
            asset_ref: None,
            component_ref: None,
            overrides: std::collections::BTreeMap::new(),
            semantic_role: None,
            text: None,
            token_bindings: None,
            variant: None,
            surface: None,
            placement: None,
            grid_span: None,
            grid_cell: None,
            stack_order: None,
            align_self: None,
            margin: None,
            keeps_space: None,
            size_rel: None,
            width_overrides: Vec::new(),
            opacity: None,
            clip_content: None,
            element: None,
            link: None,
            accessibility: None,
            icon: None,
            baseline_grid: None,
            layout_grids: Vec::new(),
            fill_color_opacity: None,
            slot: None,
            guides: Vec::new(),
            export_settings: None,
            shape: None,
        }
    }

    fn card(id: &str, text: &str, extra: bool) -> Component {
        let root_id = format!("{id}-root");
        let title_id = format!("{id}-title");
        let mut root = node(&root_id, NodeKind::Frame, None);
        root.children = vec![Id::parse(&title_id).unwrap()];
        let mut title = node(&title_id, NodeKind::Text, Some(&root_id));
        title.text = Some(TextBody {
            characters: text.to_string(),
            font_size: 16.0,
            font_id: PINNED_FONT_ID.to_string(),
            ..TextBody::default()
        });
        Component {
            nested_properties: None,
            id: Id::parse(id).unwrap(),
            name: "Card".to_string(),
            root_node_id: Id::parse(&root_id).unwrap(),
            nodes: vec![root, title],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: if extra {
                Some(vec![crate::components::ComponentProperty {
                    id: None,
                    targets: None,
                    preferred: None,
                    name: "elevated".to_string(),
                    prop_type: crate::components::ComponentPropertyType::Boolean,
                    default: json!(false),
                    options: None,
                    target: None,
                }])
            } else {
                None
            },
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        }
    }

    #[test]
    fn ds10_identical_cards_group_and_different_contract_warns_without_name_merge() {
        let mut left = card("card-a", "Design systems", false);
        left.name = "Card".to_string();
        let mut right = card("card-b", "Design systems", false);
        right.name = "Card Copy".to_string();
        let mut warned = card("card-c", "Design systems", true);
        warned.name = "Card".to_string();
        let mut lookalike = card("card-name", "A different card", false);
        lookalike.name = "Card 2".to_string();
        let mut other = card("card-other", "Another different card", false);
        other.name = "Card kopia".to_string();

        let report = find_library_duplicates(&[left, right, warned, lookalike, other]);
        assert!(!report.auto_merged);
        assert_eq!(report.hits.len(), 1);
        let hit = &report.hits[0];
        assert_eq!(hit.status, "warning");
        assert!(
            hit.warning
                .as_deref()
                .unwrap_or("")
                .contains("property contracts differ")
        );
        let mut ids: Vec<&str> = hit
            .members
            .iter()
            .map(|m| m.component_id.as_str())
            .collect();
        ids.sort_unstable();
        assert_eq!(ids, ["card-a", "card-b", "card-c"]);
        let contract = |id: &str| {
            hit.members
                .iter()
                .find(|m| m.component_id == id)
                .map(|m| m.contract.as_str())
                .unwrap()
        };
        assert_eq!(contract("card-a"), "match");
        assert_eq!(contract("card-b"), "match");
        assert_eq!(contract("card-c"), "differs");
        assert!(report.rejected_name_matches.iter().any(|pair| {
            let mut ends = [pair.left_id.as_str(), pair.right_id.as_str()];
            ends.sort_unstable();
            ends == ["card-name", "card-other"]
        }));
        assert!(
            hit.members
                .iter()
                .all(|m| m.component_id != "card-name" && m.component_id != "card-other")
        );
    }

    fn text_of(component: &crate::Component) -> String {
        component
            .nodes
            .iter()
            .find_map(|node| node.text.as_ref().map(|text| text.characters.clone()))
            .unwrap_or_default()
    }

    fn doc_with(components: Vec<crate::Component>) -> crate::Document {
        crate::Document {
            styles: Vec::new(),
            manifest: crate::Manifest {
                format_version: crate::FORMAT_VERSION,
                document_id: Id::parse("doc-ds11").unwrap(),
                project_id: Id::parse("proj-ds11").unwrap(),
                title: "DS11".to_string(),
                created_at: "2026-12-19T00:00:00Z".to_string(),
                updated_at: "2026-12-19T00:00:00Z".to_string(),
                pages: vec![crate::Page {
                    modes: std::collections::BTreeMap::new(),
                    id: Id::parse("page-1").unwrap(),
                    name: "Page".to_string(),
                    nodes: Vec::new(),
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    web: None,
                    ordered_root_ids: Vec::new(),
                    sections: Vec::new(),
                    guides: Vec::new(),
                }],
                active_branch: None,
                revision: 1,
                artwork_theme: None,
                breakpoints: Vec::new(),
                language: None,
                site: None,
            },
            tokens: Vec::new(),
            components,
            library: None,
            quality_reviews: None,
            fonts: Vec::new(),
            token_collections: Vec::new(),
            component_sets: Vec::new(),
            script_fonts: None,
            animated_pictures: None,
            export_presets: None,
        }
    }

    #[test]
    fn ds11_pin_reproduces_v1_and_rejects_second_content() {
        let mut document = doc_with(vec![card("comp-card", "Version one", false)]);
        let v1 = super::publish_library_release(&mut document, "v1").unwrap();
        document.components[0].nodes[1]
            .text
            .as_mut()
            .unwrap()
            .characters = "Version two".to_string();
        document.components[0].overrides_whitelist = vec!["rel-title.text.characters".to_string()];
        let v2 = super::publish_library_release(&mut document, "v2").unwrap();
        assert_ne!(v1, v2);
        assert_eq!(
            text_of(&document.library.as_ref().unwrap().releases[0].components[0]),
            "Version one"
        );
        super::pin_library_release(&mut document, Some("v1")).unwrap();
        let (pinned, components) = super::resolve_pinned_library(&document);
        assert!(pinned);
        assert_eq!(text_of(&components[0]), "Version one");
        assert_eq!(text_of(&document.components[0]), "Version two");
        let intruder = {
            let mut next = document.clone();
            next.components[0].nodes[1]
                .text
                .as_mut()
                .unwrap()
                .characters = "Intruder".to_string();
            super::publish_library_release(&mut next, "v1")
        };
        assert!(intruder.unwrap_err().contains("second content"));
        assert_eq!(document.library.as_ref().unwrap().releases.len(), 2);
        assert_eq!(
            document.library.as_ref().unwrap().releases[0].content_hash,
            v1
        );
    }

    #[test]
    fn a_release_records_states_and_the_hash_changes_only_with_them() {
        let mut document = doc_with(vec![
            card("v0", "Default", false),
            card("v1", "Hover", false),
        ]);
        let set: crate::component_sets::ComponentSet = serde_json::from_value(json!({
            "id": "buttons", "name": "Button",
            "axes": [{ "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Hover" } }],
            "members": [
                { "component_id": "v0", "values": ["Default"] },
                { "component_id": "v1", "values": ["Hover"] }
            ]
        })).expect("a set with states");
        document.component_sets = vec![set.clone()];
        let v1 = super::publish_library_release(&mut document, "v1").unwrap();
        assert_eq!(
            document.library.as_ref().unwrap().releases[0].component_sets[0].axes[0].states,
            set.axes[0].states
        );
        super::pin_library_release(&mut document, Some("v1")).unwrap();
        assert_eq!(
            crate::component_sets::sets_in_use(&document)[0].axes[0].states,
            set.axes[0].states
        );
        // The same set without states hashes as it did before there were any.
        let plain: crate::component_sets::ComponentSet = serde_json::from_value(json!({
            "id": "buttons", "name": "Button",
            "axes": [{ "name": "State", "values": ["Default", "Hover"] }],
            "members": [
                { "component_id": "v0", "values": ["Default"] },
                { "component_id": "v1", "values": ["Hover"] }
            ]
        }))
        .expect("a set without states");
        assert_ne!(
            super::library_content_hash(&document.components, std::slice::from_ref(&set)),
            super::library_content_hash(&document.components, std::slice::from_ref(&plain))
        );
        document.component_sets = vec![plain];
        let v2 = super::publish_library_release(&mut document, "v2").unwrap();
        assert_ne!(v1, v2);
    }

    #[test]
    fn ds12_suggests_replacement_without_removing_the_source() {
        let mut source = card("comp-old", "Old", false);
        let replacement = card("comp-new", "New", false);
        source.deprecation = Some(super::ComponentDeprecation {
            message: "Use the replacement card.".to_string(),
            replacement_id: Some(Id::parse("comp-new").unwrap()),
            date: "2026-12-19".to_string(),
        });
        let components = vec![source.clone(), replacement];
        let (suggested, deprecated) =
            super::suggest_component_selection(&components, &source.id).unwrap();
        assert!(deprecated);
        assert_eq!(suggested, "comp-new");
        assert_eq!(components[0].id.as_str(), "comp-old");
        source.deprecation.as_mut().unwrap().replacement_id = None;
        let (suggested, deprecated) =
            super::suggest_component_selection(std::slice::from_ref(&source), &source.id).unwrap();
        assert!(deprecated);
        assert_eq!(suggested, "comp-old");
    }

    #[test]
    fn ds13_migrates_twenty_instances_and_blocks_an_unresolved_conflict() {
        let mut source = card("comp-old", "Old", false);
        source.properties = Some(vec![crate::components::ComponentProperty {
            id: None,
            targets: None,
            preferred: None,
            name: "label".to_string(),
            prop_type: crate::components::ComponentPropertyType::Text,
            default: json!("Old"),
            options: None,
            target: None,
        }]);
        let mut target = card("comp-new", "New", false);
        target.properties = Some(vec![crate::components::ComponentProperty {
            id: None,
            targets: None,
            preferred: None,
            name: "caption".to_string(),
            prop_type: crate::components::ComponentPropertyType::Text,
            default: json!("New"),
            options: None,
            target: None,
        }]);
        let mut document = doc_with(vec![source, target]);
        for index in 0..20 {
            let mut instance = node(&format!("inst-{index:02}"), NodeKind::Instance, None);
            instance.component_ref = Some(Id::parse("comp-old").unwrap());
            instance
                .overrides
                .insert("label".to_string(), json!(format!("Item {index}")));
            document.manifest.pages[0].nodes.push(instance);
        }
        let ids: Vec<Id> = (0..20)
            .map(|index| Id::parse(&format!("inst-{index:02}")).unwrap())
            .collect();
        let map = vec![super::FieldMapEntry {
            from: "label".to_string(),
            to: Some("caption".to_string()),
        }];
        let target_id = Id::parse("comp-new").unwrap();
        let mut blocked = document.clone();
        blocked.manifest.pages[0].nodes[19]
            .overrides
            .insert("legacyFlag".to_string(), json!(true));
        let err = super::migrate_instances(&mut blocked, &ids, &target_id, &map, true).unwrap_err();
        assert!(err.contains("Unresolved migration conflict"));
        assert!(
            blocked.manifest.pages[0].nodes.iter().all(|node| node
                .component_ref
                .as_ref()
                .map(|id| id.as_str())
                == Some("comp-old"))
        );
        assert!(super::migrate_instances(&mut document, &ids, &target_id, &map, false).is_err());
        assert_eq!(
            document.manifest.pages[0].nodes[0]
                .component_ref
                .as_ref()
                .map(|id| id.as_str()),
            Some("comp-old")
        );
        super::migrate_instances(&mut document, &ids, &target_id, &map, true).unwrap();
        assert_eq!(document.manifest.pages[0].nodes.len(), 20);
        for (index, node) in document.manifest.pages[0].nodes.iter().enumerate() {
            assert_eq!(
                node.component_ref.as_ref().map(|id| id.as_str()),
                Some("comp-new")
            );
            assert_eq!(
                node.overrides.get("caption"),
                Some(&json!(format!("Item {index}")))
            );
        }
    }
}
