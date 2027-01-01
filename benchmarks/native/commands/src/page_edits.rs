//! A page is duplicated and layers move to another page, as `pageEdits.ts` of the TypeScript core does it. Neither
//! adds a field to the file. A copy is the whole page with its ids rewritten, so a field added later comes along; a
//! move keeps every id.

use crate::{CommandError, CommandResult};
use lh_core::prototype::{PagePrototype, PrototypeLink};
use lh_core::{Id, Node, NodeKind, SizeMode, ValidationError};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Where a layer is drawn on its page. The stored place of a layer in auto layout says nothing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DrawnBox {
    pub id: Id,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Px between what a page holds and layers that would otherwise cover it.
const PAGE_MOVE_GAP: f32 = 40.0;

fn refused(message: String) -> CommandError {
    CommandError::Validation(ValidationError::InvalidFormat(message))
}

/// The ids a link depends on.
fn link_ends(link: &PrototypeLink) -> Vec<&Id> {
    let mut ends = vec![&link.source_node_id, &link.target_frame_id];
    if let Some(change) = &link.variant_change {
        ends.push(&change.instance_node_id);
    }
    ends
}

/// Layers in the order they are painted, as their places in that order.
fn paint_order(page: &lh_core::Page, by_id: &HashMap<&Id, &Node>) -> HashMap<Id, usize> {
    let mut order = HashMap::new();
    let mut stack: Vec<&Id> = page.ordered_root_ids.iter().rev().collect();
    while let Some(id) = stack.pop() {
        if order.contains_key(id) {
            continue;
        }
        order.insert(id.clone(), order.len());
        if let Some(node) = by_id.get(id) {
            stack.extend(node.children.iter().rev());
        }
    }
    order
}

pub(crate) fn move_to_page(
    doc: &mut lh_core::Document,
    ids: &[&Id],
    page_id: &Id,
    drawn: &[DrawnBox],
    remove_links: bool,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let pages = &doc.manifest.pages;
    let target = pages
        .iter()
        .position(|page| &page.id == page_id)
        .ok_or_else(|| CommandError::NodeNotFound(page_id.clone()))?;

    let mut source = None;
    for id in ids {
        let found = pages
            .iter()
            .position(|page| page.nodes.iter().any(|node| &node.id == *id));
        let Some(found) = found else {
            let of_component = doc
                .components
                .iter()
                .any(|component| component.nodes.iter().any(|node| &node.id == *id));
            return Err(if of_component {
                refused(format!(
                    "Layer {id} is part of a component and is on no page"
                ))
            } else {
                CommandError::NodeNotFound((*id).clone())
            });
        };
        if *source.get_or_insert(found) != found {
            return Err(refused("Only layers of one page move together".to_string()));
        }
    }
    let source = source.ok_or_else(|| refused("No layer to move".to_string()))?;
    if source == target {
        return Err(refused(format!("Layer {} is already on that page", ids[0])));
    }

    let page = &pages[source];
    let by_id: HashMap<&Id, &Node> = page.nodes.iter().map(|node| (&node.id, node)).collect();
    let ancestors = |node: &Node| {
        let mut chain: Vec<&Node> = Vec::new();
        let mut seen = HashSet::from([node.id.clone()]);
        let mut parent = node.parent_id.as_ref().and_then(|id| by_id.get(id));
        while let Some(found) = parent {
            if !seen.insert(found.id.clone()) {
                break;
            }
            chain.push(found);
            parent = found.parent_id.as_ref().and_then(|id| by_id.get(id));
        }
        chain
    };
    let wanted: HashSet<&Id> = ids.iter().copied().collect();
    let mut tops: Vec<&Node> = Vec::new();
    let mut named = HashSet::new();
    for id in ids {
        let node = by_id[id];
        let above = ancestors(node);
        if !named.insert(&node.id) || above.iter().any(|parent| wanted.contains(&parent.id)) {
            continue;
        }
        for parent in above {
            if parent.kind == NodeKind::Instance {
                return Err(refused(format!(
                    "Layer {id} is inside an instance and stays with it"
                )));
            }
            if parent.locked {
                return Err(CommandError::Locked(parent.id.clone()));
            }
        }
        tops.push(node);
    }
    let mut moved: HashSet<Id> = HashSet::new();
    let mut stack: Vec<&Id> = tops.iter().map(|node| &node.id).collect();
    while let Some(id) = stack.pop() {
        let Some(node) = by_id.get(id) else { continue };
        if !moved.insert(id.clone()) {
            continue;
        }
        if node.locked {
            return Err(CommandError::Locked(id.clone()));
        }
        stack.extend(node.children.iter());
    }
    let order = paint_order(page, &by_id);
    tops.sort_by_key(|node| order.get(&node.id).copied().unwrap_or(0));

    for seen in drawn {
        let finite = [seen.x, seen.y, seen.width, seen.height]
            .iter()
            .all(|value| value.is_finite());
        if !finite || seen.width < 0.0 || seen.height < 0.0 {
            return Err(refused(format!(
                "The drawn box of {} needs finite numbers and no negative size",
                seen.id
            )));
        }
    }
    let drawn: HashMap<&Id, &DrawnBox> = drawn.iter().map(|seen| (&seen.id, seen)).collect();

    // A mask and what it masks are layers of one page.
    for node in &page.nodes {
        let mask = node
            .surface
            .as_ref()
            .and_then(|surface| surface.mask.as_ref());
        let Some(mask) = mask.and_then(|mask| Id::parse(&mask.mask_id).ok()) else {
            continue;
        };
        if by_id.contains_key(&mask) && moved.contains(&node.id) != moved.contains(&mask) {
            return Err(refused(format!(
                "Layer {} is masked by {mask}: move them together",
                node.id
            )));
        }
    }

    // Links: those whose ends all move go along, those with an end on each side cannot stay.
    let here: HashSet<&Id> = by_id.keys().copied().collect();
    let mut follow = Vec::new();
    let mut cut = Vec::new();
    let mut stay = Vec::new();
    for link in page.prototype.iter().flat_map(|proto| &proto.links) {
        let ends: Vec<&Id> = link_ends(link)
            .into_iter()
            .filter(|id| here.contains(*id))
            .collect();
        let leaving = ends.iter().filter(|id| moved.contains(**id)).count();
        if leaving == 0 {
            stay.push(link.clone());
        } else if leaving == ends.len() {
            follow.push(link.clone());
        } else {
            cut.push(link.clone());
        }
    }
    if !cut.is_empty() && !remove_links {
        let name = |id: &Id| {
            let name = by_id.get(id).map_or(id.as_str(), |node| node.name.as_str());
            serde_json::Value::from(name).to_string()
        };
        let listed: Vec<String> = cut
            .iter()
            .map(|link| {
                format!(
                    "{} ({} to {})",
                    link.id,
                    name(&link.source_node_id),
                    name(&link.target_frame_id)
                )
            })
            .collect();
        return Err(refused(format!(
            "Links cannot cross pages: {}. Say remove_links to remove them",
            listed.join(", ")
        )));
    }

    // Where each layer is drawn now, on the canvas: x, y, width, height and turn. A top layer keeps its stored
    // place. A layer that was held by turned layers keeps their turn, because nothing turns it on the new page.
    let boxes: Vec<[f32; 5]> = tops
        .iter()
        .map(|node| {
            let seen = drawn.get(&node.id);
            let own = &node.geometry;
            let (width, height) =
                seen.map_or((own.width, own.height), |seen| (seen.width, seen.height));
            if node.parent_id.is_none() {
                return [own.x, own.y, width, height, own.rotation];
            }
            let mut chain = ancestors(node);
            chain.reverse();
            chain.push(node);
            // From the outside in: a pinned layer is where its anchors put it, not at its stored place, and a
            // turned one turns what it holds.
            let mut inner = chain[0].geometry.clone();
            let mut held = shown(&inner);
            for next in &chain[1..] {
                let size = if next.id == node.id {
                    (width, height)
                } else {
                    (next.geometry.width, next.geometry.height)
                };
                inner = geometry_in(next, &inner, size);
                held = placed_in_parent(&inner, held);
            }
            let turn = held[4] as f32;
            match seen {
                Some(seen) => [seen.x, seen.y, width, height, turn],
                None => [
                    thousandth(held[0]),
                    thousandth(held[1]),
                    inner.width,
                    inner.height,
                    turn,
                ],
            }
        })
        .collect();
    let there: Vec<[f32; 4]> = pages[target]
        .nodes
        .iter()
        .filter(|node| pages[target].ordered_root_ids.contains(&node.id))
        .map(|node| {
            let g = &node.geometry;
            [g.x, g.y, g.width, g.height]
        })
        .collect();
    let covers = boxes.iter().any(|a| {
        there.iter().any(|b| {
            a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
        })
    });
    let shift = if covers {
        let right = there
            .iter()
            .fold(f32::NEG_INFINITY, |right, b| right.max(b[0] + b[2]));
        let left = boxes.iter().fold(f32::INFINITY, |left, a| left.min(a[0]));
        right + PAGE_MOVE_GAP - left
    } else {
        0.0
    };

    // Everything is checked: change the document.
    let tops: Vec<Landing> = tops
        .iter()
        .zip(&boxes)
        .map(|(node, place)| Landing {
            id: node.id.clone(),
            parent_id: node.parent_id.clone(),
            x: place[0] + shift,
            y: place[1],
            rotation: place[4],
            size: (place[2], place[3]),
        })
        .collect();
    let top_ids: HashSet<&Id> = tops.iter().map(|top| &top.id).collect();
    let start = pages[source]
        .prototype
        .as_ref()
        .and_then(|proto| proto.start_frame_id.clone());
    let start_leaves = start.as_ref().is_some_and(|id| moved.contains(id));
    changed_ids.extend(tops.iter().map(|top| top.id.clone()));

    let page = &mut doc.manifest.pages[source];
    for top in &tops {
        for node in &mut page.nodes {
            if Some(&node.id) == top.parent_id.as_ref() {
                node.children.retain(|child| child != &top.id);
            }
            if node.id != top.id {
                continue;
            }
            node.geometry.x = top.x;
            node.geometry.y = top.y;
            node.geometry.rotation = top.rotation;
            // What filled a frame or was pinned to it has no frame any more: it keeps the size it had there.
            if top.parent_id.is_some() {
                let (width, height) = top.size;
                if node.size_mode.0 == SizeMode::Fill {
                    node.geometry.width = width;
                    node.size_mode.0 = SizeMode::Fixed;
                }
                if node.size_mode.1 == SizeMode::Fill {
                    node.geometry.height = height;
                    node.size_mode.1 = SizeMode::Fixed;
                }
            }
            node.parent_id = None;
            // A pin needs a parent, and a fill a layout, at every width. What else a range says stays with it.
            node.placement = None;
            for entry in &mut node.width_overrides {
                entry.set.placement = None;
                if let Some(modes) = &mut entry.set.size_mode {
                    if modes.0 == SizeMode::Fill {
                        modes.0 = SizeMode::Fixed;
                    }
                    if modes.1 == SizeMode::Fill {
                        modes.1 = SizeMode::Fixed;
                    }
                }
            }
            node.width_overrides
                .retain(|entry| entry.set != Default::default());
        }
    }
    for section in &mut page.sections {
        section.frame_ids.retain(|id| !moved.contains(id));
    }
    page.ordered_root_ids.retain(|id| !top_ids.contains(id));
    let (gone, kept): (Vec<Node>, Vec<Node>) = std::mem::take(&mut page.nodes)
        .into_iter()
        .partition(|node| moved.contains(&node.id));
    page.nodes = kept;

    let links_change = !follow.is_empty() || !cut.is_empty() || start_leaves;
    if links_change && let Some(proto) = &mut page.prototype {
        proto.links = stay;
        if start_leaves {
            proto.start_frame_id = None;
        }
        if proto.links.is_empty() && proto.start_frame_id.is_none() {
            page.prototype = None;
        }
    }
    changed_ids.extend(cut.into_iter().map(|link| link.id));

    let page = &mut doc.manifest.pages[target];
    // The start screen is named on the other page only when that page has no prototype of its own.
    let start_follows = start_leaves && page.prototype.is_none();
    if !follow.is_empty() || start_follows {
        let proto = page.prototype.get_or_insert_with(|| PagePrototype {
            start_frame_id: None,
            links: Vec::new(),
        });
        if start_follows {
            proto.start_frame_id = start;
        }
        proto.links.extend(follow);
    }
    page.nodes.extend(gone);
    page.ordered_root_ids
        .extend(tops.into_iter().map(|top| top.id));
    Ok(())
}

/// A layer that moves by itself and the place it gets.
struct Landing {
    id: Id,
    parent_id: Option<Id>,
    x: f32,
    y: f32,
    rotation: f32,
    /// Its size in the frame it leaves: drawn, else what its pin or its stored place say.
    size: (f32, f32),
}

/// A box as the picture shows it: x, y, width, height before the turn about its middle, and the turn in degrees.
fn shown(g: &lh_core::Geometry) -> [f64; 5] {
    [g.x, g.y, g.width, g.height, g.rotation].map(f64::from)
}

/// The geometry of `node` in a holder of this size, where a pin of the layer has the say.
fn geometry_in(node: &Node, holder: &lh_core::Geometry, size: (f32, f32)) -> lh_core::Geometry {
    let mut own = node.geometry.clone();
    (own.width, own.height) = size;
    if let Some(pin) = &node.placement {
        (own.x, own.width) = pin
            .x
            .resolve(holder.width, own.width, node.min.0, node.max.0);
        (own.y, own.height) = pin
            .y
            .resolve(holder.height, own.height, node.min.1, node.max.1);
    }
    own
}

/// Where a layer with this geometry shows when its parent shows at `parent`: `placedInParent` of the TypeScript
/// core. A turn is clockwise on screen.
fn placed_in_parent(own: &lh_core::Geometry, parent: [f64; 5]) -> [f64; 5] {
    let [px, py, pw, ph, turn] = parent;
    let [x, y, width, height, rotation] = shown(own);
    let (mut x, mut y) = (px + x, py + y);
    if turn % 360.0 != 0.0 {
        let (sin, cos) = turn.to_radians().sin_cos();
        let (dx, dy) = (
            x + width / 2.0 - (px + pw / 2.0),
            y + height / 2.0 - (py + ph / 2.0),
        );
        x = px + pw / 2.0 + dx * cos - dy * sin - width / 2.0;
        y = py + ph / 2.0 + dx * sin + dy * cos - height / 2.0;
    }
    [x, y, width, height, turn + rotation]
}

/// A turn leaves tails in the last places of a number.
fn thousandth(value: f64) -> f32 {
    ((value * 1000.0).round() / 1000.0) as f32
}

/// Every id a new one must differ from.
fn taken_ids(doc: &lh_core::Document) -> HashSet<String> {
    let manifest = &doc.manifest;
    let mut taken: Vec<&Id> = vec![&manifest.document_id, &manifest.project_id];
    for page in &manifest.pages {
        taken.push(&page.id);
        taken.extend(page.nodes.iter().map(|node| &node.id));
        taken.extend(page.sections.iter().map(|section| &section.id));
        taken.extend(page.export_areas.iter().map(|area| &area.id));
        taken.extend(
            page.prototype
                .iter()
                .flat_map(|proto| proto.links.iter().map(|link| &link.id)),
        );
    }
    taken.extend(doc.tokens.iter().map(|token| &token.id));
    taken.extend(manifest.breakpoints.iter().map(|range| &range.id));
    for component in &doc.components {
        taken.push(&component.id);
        taken.extend(component.nodes.iter().map(|node| &node.id));
    }
    taken
        .into_iter()
        .map(|id| id.as_str().to_string())
        .collect()
}

pub(crate) fn duplicate_page(
    doc: &mut lh_core::Document,
    id: &Id,
    new_id: &Id,
    name: String,
    deleted: &HashSet<String>,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let at = doc
        .manifest
        .pages
        .iter()
        .position(|page| &page.id == id)
        .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
    let taken = taken_ids(doc);
    let free = |value: &str| !taken.contains(value) && !deleted.contains(value);
    if !free(new_id.as_str()) {
        return Err(refused(format!("Duplicate or deleted page id {new_id}")));
    }

    let mut copy = doc.manifest.pages[at].clone();
    copy.id = new_id.clone();
    copy.name = name;

    let mut count = 0usize;
    let mut next = || -> CommandResult<Id> {
        count += 1;
        let value = format!("{new_id}-{count}");
        match Id::parse(&value) {
            Ok(made) if free(&value) => Ok(made),
            _ => Err(refused(format!(
                "The id {value} of the copy is taken or too long: give another new_id"
            ))),
        }
    };
    let mut layers: HashMap<Id, Id> = HashMap::new();
    for node in &copy.nodes {
        layers.insert(node.id.clone(), next()?);
    }
    // A copy keeps the words and the hiding, not the file name: a second page may not claim it.
    // A social picture that is a frame of this page points at the frame's copy.
    if let Some(web) = copy.web.as_mut().and_then(serde_json::Value::as_object_mut) {
        web.remove("path");
        if let Some(image) = web
            .get_mut("image")
            .and_then(serde_json::Value::as_object_mut)
        {
            if let Some(serde_json::Value::String(node_id)) = image.get_mut("node_id") {
                if let Ok(id) = Id::parse(node_id) {
                    if let Some(copy_id) = layers.get(&id) {
                        *node_id = copy_id.as_str().to_string();
                    }
                }
            }
        }
    }
    let layer = |id: &Id| layers.get(id).unwrap_or(id).clone();
    for node in &mut copy.nodes {
        node.id = layer(&node.id);
        node.parent_id = node.parent_id.as_ref().map(layer);
        node.children = node.children.iter().map(layer).collect();
        // A link to a layer of the page, or to the page itself, is one to the copy.
        lh_core::links::retarget_links(node, &|target| {
            if let Some(to) = target.strip_prefix("node:") {
                let copy = Id::parse(to).ok().and_then(|to| layers.get(&to).cloned())?;
                return Some(format!("node:{copy}"));
            }
            (target.strip_prefix("page:") == Some(id.as_str())).then(|| format!("page:{new_id}"))
        });
        // A mask and the arguments of a boolean shape are layers of the same page.
        if let Some(surface) = &mut node.surface {
            let renamed = |id: &mut String| {
                if let Some(copy) = Id::parse(id.as_str()).ok().and_then(|id| layers.get(&id)) {
                    *id = copy.as_str().to_string();
                }
            };
            if let Some(mask) = &mut surface.mask {
                renamed(&mut mask.mask_id);
            }
            if let Some(boolean) = &mut surface.boolean_op {
                boolean.argument_ids.iter_mut().for_each(renamed);
            }
        }
    }
    copy.ordered_root_ids = copy.ordered_root_ids.iter().map(layer).collect();
    for section in &mut copy.sections {
        section.id = next()?;
        section.frame_ids = section
            .frame_ids
            .iter()
            .filter(|id| layers.contains_key(id))
            .map(layer)
            .collect();
    }
    for area in &mut copy.export_areas {
        area.id = next()?;
    }
    if let Some(proto) = &mut copy.prototype {
        let had = !proto.links.is_empty() || proto.start_frame_id.is_some();
        // A link that already leads nowhere is not copied.
        proto
            .links
            .retain(|link| link_ends(link).iter().all(|id| layers.contains_key(id)));
        for link in &mut proto.links {
            link.id = next()?;
            link.source_node_id = layer(&link.source_node_id);
            link.target_frame_id = layer(&link.target_frame_id);
            if let Some(change) = &mut link.variant_change {
                change.instance_node_id = layer(&change.instance_node_id);
            }
        }
        proto.start_frame_id = proto
            .start_frame_id
            .as_ref()
            .filter(|id| layers.contains_key(id))
            .map(layer);
        if had && proto.links.is_empty() && proto.start_frame_id.is_none() {
            copy.prototype = None;
        }
    }
    for guide in &mut copy.guides {
        guide.id = next()?;
    }
    for node in &mut copy.nodes {
        for guide in &mut node.guides {
            guide.id = next()?;
        }
    }

    changed_ids.push(copy.id.clone());
    changed_ids.extend(copy.nodes.iter().map(|node| node.id.clone()));
    doc.manifest.pages.insert(at + 1, copy);
    Ok(())
}
