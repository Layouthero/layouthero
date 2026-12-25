//! Layers that were only moved or resized, as a drag does it with every frame (P1-B-05).
//!
//! A field patch lays the page out and builds the display list again, which costs the same however
//! little changed: about 20 ms on a page of 5200 layers. A layer that lies freely in its parent takes
//! what is in it along and changes nothing else, so here its boxes, its display items and its place
//! in the document are shifted, and the time goes with the layers that move.

use super::{
    AdapterError, ClipChain, Diagnostic, DisplayItem, FrameStats, Geometry, Id, Node, NodeChange,
    NodeKind, ProjectionProfile, ProjectionSession, Retained, SceneNode, changed_image_regions,
    drawn_surface, ink_margin, ink_rect, intersect_geometry, merge_regions, shift_hit,
};
use lh_core::{Layout, SizeMode};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

/// The answer to a patch that moved layers: what stays the same is not sent again.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MovedWire<'a> {
    ok: bool,
    revision: u64,
    width: u32,
    height: u32,
    /// `nodes` holds only the layers that moved; the other boxes, the diagnostics and the layout
    /// hash are those of the frame before.
    moved_only: bool,
    layout_content_hash: &'a str,
    nodes: Vec<&'a SceneNode>,
    diagnostics: [Diagnostic; 0],
    stats: &'a FrameStats,
    rgba_ptr: u32,
    rgba_len: u32,
}

/// One layer to move: its place in the page, and its new geometry.
struct Move {
    page: usize,
    node: usize,
    to: Geometry,
    by: Shift,
}

/// How far a box goes, and how much larger it gets.
#[derive(Clone, Copy, Default)]
struct Shift {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

impl ProjectionSession {
    /// Show the document after `changes` when all they do is move or resize layers that lie freely in
    /// their parents, and nothing in them depends on their size. Returns the places of the moved boxes in the scene, or `None`, with nothing
    /// changed, when the edit is more than that or cannot be bounded: then it is for
    /// [`Self::patch_layout`]. The pixels follow in [`Self::rasterize_pending`].
    ///
    /// The boxes are those of a new projection and so are the pixels, but for the last bit of an
    /// outline that is shifted instead of shaped again (one step of 255 on its edge). The layout hash
    /// stays the one before. So this is for the frames of a gesture; the edit at its end is an
    /// ordinary patch, which draws the moved layers again.
    pub fn move_layers(
        &mut self,
        base_revision: u64,
        revision: u64,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        changes: &[NodeChange],
    ) -> Option<Vec<usize>> {
        let kept = self.retained.as_ref()?;
        let document = self.document.as_ref()?;
        let scene = self.scene.as_ref()?;
        if self.disposed
            || self.font_dirty
            || !self.rasterized
            || self.rgba.is_empty()
            || self.profile != profile
            || (kept.layout.width, kept.layout.height) != (width, height)
            || document.manifest.revision != base_revision
            || changes.is_empty()
            || self.items.iter().any(has_fx)
        {
            return None;
        }
        let places: HashMap<&str, (usize, usize)> = document
            .manifest
            .pages
            .iter()
            .enumerate()
            .flat_map(|(page, p)| {
                let ids = p.nodes.iter().map(|node| node.id.as_str());
                ids.enumerate().map(move |(node, id)| (id, (page, node)))
            })
            .collect();
        let boxes: HashMap<&str, usize> = scene
            .nodes
            .iter()
            .enumerate()
            .map(|(index, node)| (node.id.as_str(), index))
            .collect();
        let node_of = |id: &str| -> Option<&Node> {
            let (page, node) = *places.get(id)?;
            Some(&document.manifest.pages[page].nodes[node])
        };

        let mut moves = Vec::with_capacity(changes.len());
        for change in changes {
            let (page, index) = *places.get(change.id.as_str())?;
            let node = &document.manifest.pages[page].nodes[index];
            let to = moved_to(node, change)?;
            let parent = match &node.parent_id {
                Some(id) => Some((
                    node_of(id.as_str())?,
                    &scene.nodes[*boxes.get(id.as_str())?],
                )),
                None => None,
            };
            let placed = &scene.nodes[*boxes.get(change.id.as_str())?];
            let origin = parent.map_or((0.0, 0.0), |(_, placed)| (placed.x, placed.y));
            // The layout must have put it where its own numbers say.
            let near = |a: f32, b: f32| (a - b).abs() < 0.01;
            let free = parent.is_none_or(|(parent, _)| matches!(parent.layout, Layout::None))
                && node.placement.is_none()
                && node.width_overrides.is_empty()
                && near(placed.x - origin.0, node.geometry.x)
                && near(placed.y - origin.1, node.geometry.y);
            let by = Shift {
                x: to.x - node.geometry.x,
                y: to.y - node.geometry.y,
                width: to.width - node.geometry.width,
                height: to.height - node.geometry.height,
            };
            let resized = by.width != 0.0 || by.height != 0.0;
            let resizable = || {
                let within = |v: f32, min: f32, max: f32| v > 0.0 && v >= min && v <= max;
                node.kind != NodeKind::Text
                    && placed.hit.is_none()
                    && matches!(node.layout, Layout::None)
                    && node.size_mode == (SizeMode::Fixed, SizeMode::Fixed)
                    && near(placed.width, node.geometry.width)
                    && near(placed.height, node.geometry.height)
                    && within(to.width, node.min.0, node.max.0)
                    && within(to.height, node.min.1, node.max.1)
                    && node.children.iter().all(|child| {
                        node_of(child.as_str()).is_some_and(|child| child.placement.is_none())
                    })
            };
            if !free || (resized && !resizable()) {
                return None;
            }
            moves.push(Move {
                page,
                node: index,
                to,
                by,
            });
        }

        // Every layer that goes along, how far, and the clip it is drawn in afterwards.
        let base = self.base();
        let moved_ids: HashMap<&str, Shift> = moves
            .iter()
            .map(|m| {
                let node = &document.manifest.pages[m.page].nodes[m.node];
                (node.id.as_str(), m.by)
            })
            .collect();
        let mut along: BTreeMap<usize, Along> = BTreeMap::new();
        let mut regions = Vec::new();
        for m in &moves {
            let root = &document.manifest.pages[m.page].nodes[m.node];
            // The frames around it, from the outside in.
            let mut around = Vec::new();
            let mut cursor = root.parent_id.as_ref();
            let mut taken = false;
            while let Some(id) = cursor {
                let parent = node_of(id.as_str())?;
                taken |= moved_ids.contains_key(id.as_str());
                around.push(parent);
                cursor = parent.parent_id.as_ref();
            }
            if taken {
                continue; // It is in another layer that moves, and is visited with that one.
            }
            let mut clip = ClipChain::default();
            for frame in around.iter().rev() {
                let placed = &scene.nodes[*boxes.get(frame.id.as_str())?];
                if placed.rotation != 0.0 {
                    return None;
                }
                if frame.kind == NodeKind::Frame {
                    clip = clip.inside(
                        item_box(placed, Shift::default(), base),
                        drawn_surface(document, frame, profile).as_deref(),
                    );
                }
            }
            let (mut before, mut after) = (None, None);
            let mut open = vec![(root, (0.0, 0.0), clip)];
            while let Some((node, outer, clip)) = open.pop() {
                let own = moved_ids.get(node.id.as_str()).copied().unwrap_or_default();
                let by = Shift {
                    x: outer.0 + own.x,
                    y: outer.1 + own.y,
                    ..own
                };
                let at = *boxes.get(node.id.as_str())?;
                let placed = &scene.nodes[at];
                if placed.rotation != 0.0 {
                    return None;
                }
                if !self.unknown_effect {
                    let margin = ink_margin(node)?;
                    let ink = |by| ink_rect(item_box(placed, by, base), margin, &self.view());
                    before = union(before, ink(Shift::default())?);
                    after = union(after, ink(by)?);
                }
                let here = item_box(placed, by, base);
                for child in &node.children {
                    let inner = if node.kind == NodeKind::Frame {
                        clip.inside(here, drawn_surface(document, node, profile).as_deref())
                    } else {
                        clip.clone()
                    };
                    open.push((node_of(child.as_str())?, (by.x, by.y), inner));
                }
                let clip = if node.kind == NodeKind::Text {
                    clip.inside(here, None)
                } else {
                    clip
                };
                along.insert(at, Along { by, clip });
            }
            let surface = Geometry {
                x: 0.0,
                y: 0.0,
                width: scene.width as f32,
                height: scene.height as f32,
                rotation: 0.0,
            };
            regions.extend(
                [before, after]
                    .into_iter()
                    .flatten()
                    .map(|ink| intersect_geometry(ink, surface))
                    .filter(|ink| ink.width > 0.0 && ink.height > 0.0),
            );
        }
        drop(places);
        let by_id: HashMap<String, Along> = along
            .iter()
            .map(|(at, along)| (scene.nodes[*at].id.clone(), along.clone()))
            .collect();
        drop(boxes);

        // Nothing below can fail: the document, the boxes and the display list change together.
        let kept = self.retained.as_mut()?;
        let document = self.document.as_mut()?;
        let scene = self.scene.as_mut()?;
        for m in &moves {
            let node = &mut document.manifest.pages[m.page].nodes[m.node];
            let length = |node: &Node| serde_json::to_string(node).map_or(0, |json| json.len());
            let old = length(node);
            node.geometry = m.to;
            kept.doc_bytes = kept.doc_bytes.saturating_sub(old) + length(node);
            kept.moved.insert(node.id.clone());
        }
        document.manifest.revision = revision;
        scene.revision = revision;
        for (at, Along { by, .. }) in &along {
            let node = &mut scene.nodes[*at];
            node.x += by.x;
            node.y += by.y;
            node.width += by.width;
            node.height += by.height;
            if let Some(hit) = &mut node.hit {
                shift_hit(hit, by.x, by.y);
            }
            for link in &mut node.links {
                link.x += by.x;
                link.y += by.y;
            }
        }
        self.items = std::mem::take(&mut self.items)
            .into_iter()
            .map(|item| match by_id.get(item_id(&item)) {
                Some(along) => moved_item(item, along),
                None => item,
            })
            .collect();

        let surface = (scene.width, scene.height);
        let view = self.view();
        let images =
            changed_image_regions(&self.items, &self.drawn_images, &view, surface.0, surface.1);
        regions.extend(images);
        let pixels = std::mem::take(&mut self.rgba);
        self.pending = (!self.unknown_effect).then(|| (merge_regions(regions), pixels));
        self.png.clear();
        self.rasterized = false;
        self.stats = FrameStats {
            mode: "move".to_string(),
            ..FrameStats::default()
        };
        Some(along.into_keys().collect())
    }

    /// The frame after [`Self::move_layers`]: the boxes at `moved` and where the pixels are.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn moved_json(
        &self,
        moved: &[usize],
        rgba_ptr: u32,
        rgba_len: u32,
    ) -> Result<String, AdapterError> {
        let scene = self.scene()?;
        let wire = MovedWire {
            ok: true,
            revision: scene.revision,
            width: scene.width,
            height: scene.height,
            moved_only: true,
            layout_content_hash: &scene.layout_content_hash,
            nodes: moved.iter().map(|at| &scene.nodes[*at]).collect(),
            diagnostics: [],
            stats: &self.stats,
            rgba_ptr,
            rgba_len,
        };
        serde_json::to_string(&wire).map_err(|err| AdapterError::Document(err.to_string()))
    }
}

/// The layers moved since the last projection: the layout engine and the exact pixels wait for the
/// next one.
pub(super) fn take_moved(kept: &mut Option<Retained>) -> BTreeSet<Id> {
    kept.as_mut()
        .map(|kept| std::mem::take(&mut kept.moved))
        .unwrap_or_default()
}

/// How far a layer goes, and the clip it is drawn in there.
#[derive(Clone)]
struct Along {
    by: Shift,
    clip: ClipChain,
}

/// Where `change` puts the layer, when its box is all that changes.
fn moved_to(node: &Node, change: &NodeChange) -> Option<Geometry> {
    if change.fields.len() != 1 {
        return None;
    }
    let to: Geometry = serde_json::from_value(change.fields.get("geometry")?.clone()).ok()?;
    let limit = lh_core::MAX_COORDINATE;
    let fits = |v: f32| v.is_finite() && v.abs() <= limit;
    let numbers = [to.x, to.y, to.width, to.height];
    (to.rotation == node.geometry.rotation && numbers.into_iter().all(fits)).then_some(to)
}

/// The box as the display list has it: near the origin of the window instead of the page.
fn item_box(placed: &SceneNode, by: Shift, base: (f32, f32)) -> Geometry {
    Geometry {
        x: placed.x + by.x - base.0,
        y: placed.y + by.y - base.1,
        width: placed.width + by.width,
        height: placed.height + by.height,
        rotation: 0.0,
    }
}

fn union(a: Option<Geometry>, b: Geometry) -> Option<Geometry> {
    let Some(a) = a else {
        return Some(b);
    };
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Some(Geometry {
        x,
        y,
        width: (a.x + a.width).max(b.x + b.width) - x,
        height: (a.y + a.height).max(b.y + b.height) - y,
        rotation: 0.0,
    })
}

/// Whether the item draws other layers too (mask, boolean, group, a faded layer) or what is under it.
fn has_fx(item: &DisplayItem) -> bool {
    match item {
        DisplayItem::Clipped { item, .. } => has_fx(item),
        DisplayItem::Surface { fx, .. } => fx.is_some(),
        DisplayItem::Faded { .. } => true,
        _ => false,
    }
}

fn item_id(item: &DisplayItem) -> &str {
    match item {
        DisplayItem::Clipped { item, .. } => item_id(item),
        DisplayItem::Rect { id, .. }
        | DisplayItem::Ellipse { id, .. }
        | DisplayItem::GlyphInk { id, .. }
        | DisplayItem::GlyphPaint { id, .. }
        | DisplayItem::Text { id, .. }
        | DisplayItem::Path { id, .. }
        | DisplayItem::Clip { id, .. }
        | DisplayItem::TransformItem { id, .. }
        | DisplayItem::Surface { id, .. } => id.as_str(),
        // Never asked: a page with a faded layer is not moved this way, see `has_fx`.
        DisplayItem::Faded { .. } => "",
    }
}

fn moved_item(item: DisplayItem, along: &Along) -> DisplayItem {
    let mut item = match item {
        DisplayItem::Clipped { item, .. } => *item,
        item => item,
    };
    let by = along.by;
    match &mut item {
        DisplayItem::Rect { rect, clip, .. }
        | DisplayItem::Ellipse { rect, clip, .. }
        | DisplayItem::Surface { rect, clip, .. }
        | DisplayItem::Text { rect, clip, .. }
        | DisplayItem::Path { rect, clip, .. }
        | DisplayItem::GlyphInk { rect, clip, .. }
        | DisplayItem::GlyphPaint { rect, clip, .. } => {
            rect.x += by.x;
            rect.y += by.y;
            rect.width += by.width;
            rect.height += by.height;
            *clip = along.clip.rect;
        }
        DisplayItem::Clip { .. }
        | DisplayItem::TransformItem { .. }
        | DisplayItem::Clipped { .. }
        | DisplayItem::Faded { .. } => {}
    }
    let shift = |contours: &mut Arc<Vec<Vec<(f32, f32)>>>| {
        let shifted = contours
            .iter()
            .map(|ring| ring.iter().map(|(x, y)| (x + by.x, y + by.y)).collect())
            .collect();
        *contours = Arc::new(shifted);
    };
    match &mut item {
        DisplayItem::GlyphInk { contours, .. } => shift(contours),
        DisplayItem::GlyphPaint {
            cut, fill, outline, ..
        } => {
            cut.x += by.x;
            cut.y += by.y;
            cut.width += by.width;
            cut.height += by.height;
            shift(fill);
            shift(outline);
        }
        _ => {}
    }
    match &along.clip.shapes {
        Some(shapes) => DisplayItem::Clipped {
            item: Box::new(item),
            shapes: shapes.clone(),
        },
        None => item,
    }
}

#[cfg(test)]
mod tests {
    use super::super::RenderRegion;
    use super::*;
    use serde_json::{Value, json};

    const SIZE: f32 = 400.0;
    const SHAPES: ProjectionProfile = ProjectionProfile::Shapes;

    fn node(id: &str, kind: &str, parent: Option<&str>, at: [f32; 4], extra: Value) -> Value {
        let [x, y, width, height] = at;
        let mut node = json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": x, "y": y, "width": width, "height": height, "rotation": 0.0},
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "min": [0.0, 0.0], "max": [10000.0, 10000.0],
            "paint": {"solid": {"r": 200, "g": 60, "b": 40, "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        });
        for (key, value) in extra.as_object().unwrap() {
            node[key] = value.clone();
        }
        node
    }

    fn solid(r: u8, g: u8, b: u8) -> Value {
        json!({"solid": {"r": r, "g": g, "b": b, "a": 255}})
    }

    /// A card that a token gives round corners and that cuts off what is in it, a row with round
    /// corners of its own in it, texts and loose layers.
    fn document() -> Value {
        let text = |characters: &str| json!({"characters": characters, "font_id": "inter-regular-4.0", "font_size": 18.0});
        let row = json!({"row": {"gap": 6.0, "padding": {"top": 4.0, "right": 4.0, "bottom": 4.0, "left": 4.0}, "align": "start"}});
        let mut nodes = vec![
            node(
                "back",
                "rect",
                None,
                [0.0, 0.0, 400.0, 400.0],
                json!({"paint": solid(240, 240, 250)}),
            ),
            node(
                "card",
                "frame",
                None,
                [30.0, 40.0, 180.0, 140.0],
                json!({"paint": solid(255, 255, 255), "token_bindings": {"radius": "round"}}),
            ),
            node(
                "row",
                "frame",
                Some("card"),
                [10.0, 12.0, 150.0, 50.0],
                json!({
                    "paint": solid(220, 230, 250), "layout": row,
                    "surface": {"corners": {"radii": [12.0, 12.0, 12.0, 12.0], "smooth": 0.0, "proportion_lock": true}}
                }),
            ),
            node("a", "rect", Some("row"), [0.0, 0.0, 30.0, 30.0], json!({})),
            node(
                "b",
                "ellipse",
                Some("row"),
                [0.0, 0.0, 40.0, 30.0],
                json!({"paint": solid(20, 120, 60)}),
            ),
            node(
                "words",
                "text",
                Some("card"),
                [120.0, 90.0, 100.0, 30.0],
                json!({"paint": solid(10, 10, 30), "text": text("Words")}),
            ),
            node(
                "over",
                "rect",
                Some("card"),
                [150.0, 110.0, 60.0, 60.0],
                json!({"paint": solid(90, 60, 200)}),
            ),
            node(
                "loose",
                "rect",
                None,
                [260.0, 200.0, 60.0, 40.0],
                json!({"paint": solid(240, 180, 30)}),
            ),
            node(
                "label",
                "text",
                None,
                [250.0, 260.0, 120.0, 30.0],
                json!({"paint": solid(10, 10, 30), "text": text("Label")}),
            ),
        ];
        let links: Vec<(String, String)> = nodes
            .iter()
            .filter_map(|n| {
                Some((
                    n["parent_id"].as_str()?.to_string(),
                    n["id"].as_str()?.to_string(),
                ))
            })
            .collect();
        for (parent, child) in links {
            let parent = nodes
                .iter_mut()
                .find(|n| n["id"] == parent.as_str())
                .unwrap();
            parent["children"]
                .as_array_mut()
                .unwrap()
                .push(json!(child));
        }
        let roots: Vec<Value> = nodes
            .iter()
            .filter(|n| n["parent_id"].is_null())
            .map(|n| n["id"].clone())
            .collect();
        json!({
            "manifest": {
                "format_version": 1, "document_id": "moved", "project_id": "p", "title": "Moved",
                "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
                "pages": [{"id": "page", "name": "Page", "ordered_root_ids": roots, "nodes": nodes}]
            },
            "tokens": [{"id": "round", "name": "Round", "kind": "radius", "value": 18, "alias": null}],
            "components": []
        })
    }

    fn field<'a>(document: &'a mut Value, id: &str, key: &str) -> &'a mut Value {
        let nodes = document["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap();
        &mut nodes.iter_mut().find(|n| n["id"] == id).unwrap()[key]
    }

    fn open(document: &Value, region: Option<RenderRegion>) -> ProjectionSession {
        ProjectionSession::open_frame_region(
            &document.to_string(),
            SIZE,
            SIZE,
            SHAPES,
            true,
            region,
        )
        .unwrap()
    }

    /// Moves the layers in the document and in the session, as one frame of a drag.
    fn step(
        session: &mut ProjectionSession,
        document: &mut Value,
        ids: &[&str],
        by: (f32, f32),
    ) -> Option<Vec<usize>> {
        let changes: Vec<NodeChange> = ids
            .iter()
            .map(|id| {
                let geometry = field(document, id, "geometry");
                geometry["x"] = json!(geometry["x"].as_f64().unwrap() as f32 + by.0);
                geometry["y"] = json!(geometry["y"].as_f64().unwrap() as f32 + by.1);
                let fields = [("geometry".to_string(), geometry.clone())];
                NodeChange {
                    id: (*id).to_string(),
                    fields: fields.into_iter().collect(),
                }
            })
            .collect();
        let moved = session.move_layers(1, 1, SIZE, SIZE, SHAPES, &changes);
        session.rasterize_pending();
        moved
    }

    fn assert_same(session: &ProjectionSession, document: &Value, region: Option<RenderRegion>) {
        let full = open(document, region);
        let (shown, wanted) = (session.scene().unwrap(), full.scene().unwrap());
        assert_eq!(shown.nodes, wanted.nodes);
        assert_eq!(shown.diagnostics, wanted.diagnostics);
        let (shown, wanted) = (session.rgba().unwrap(), full.rgba().unwrap());
        let off = shown.iter().zip(wanted).map(|(a, b)| a.abs_diff(*b)).max();
        let bound = u8::from(session.stats().mode == "move");
        assert!(off <= Some(bound), "a pixel is off by {off:?}");
    }

    #[test]
    fn a_moved_layer_looks_like_in_a_new_projection() {
        let near = RenderRegion {
            x: -20.0,
            y: 10.0,
            width: 640,
            height: 600,
            scale: 2.0,
        };
        for region in [None, Some(near)] {
            for ids in [
                &["card"][..],
                &["loose"],
                &["over", "words"],
                &["row"],
                &["loose", "card", "label"],
                &["card", "over"],
            ] {
                let mut document = document();
                let mut session = open(&document, region);
                for by in [
                    (7.0, 3.0),
                    (31.0, -12.0),
                    (-60.0, 25.0),
                    (400.0, 0.0),
                    (-390.0, 8.0),
                ] {
                    let moved = step(&mut session, &mut document, ids, by);
                    assert!(moved.is_some(), "{ids:?}");
                    assert_eq!(session.stats().mode, "move");
                    assert!(!session.stats().full_redraw);
                    assert_same(&session, &document, region);
                }
            }
        }
    }

    #[test]
    fn a_resized_layer_looks_like_in_a_new_projection() {
        for id in ["loose", "over", "card"] {
            let mut document = document();
            let mut session = open(&document, None);
            for [x, y, width, height] in [
                [9.0, 4.0, 200.0, 90.0],
                [-30.0, 20.0, 60.5, 41.0],
                [80.0, 90.0, 330.0, 300.0],
            ] {
                let geometry =
                    json!({"x": x, "y": y, "width": width, "height": height, "rotation": 0.0});
                *field(&mut document, id, "geometry") = geometry.clone();
                let change = NodeChange {
                    id: id.to_string(),
                    fields: [("geometry".to_string(), geometry)].into_iter().collect(),
                };
                assert!(
                    session
                        .move_layers(1, 1, SIZE, SIZE, SHAPES, &[change])
                        .is_some(),
                    "{id}"
                );
                session.rasterize_pending();
                assert_same(&session, &document, None);
            }
        }
    }

    #[test]
    fn the_edit_after_the_drag_is_an_ordinary_patch_that_knows_the_new_places() {
        let mut document = document();
        let mut session = open(&document, None);
        step(&mut session, &mut document, &["card"], (40.0, 60.0)).unwrap();
        step(&mut session, &mut document, &["over"], (-30.0, 5.0)).unwrap();
        *field(&mut document, "a", "geometry") =
            json!({"x": 0.0, "y": 0.0, "width": 50.0, "height": 20.0, "rotation": 0.0});
        document["manifest"]["revision"] = json!(2);
        let fields = [(
            "geometry".to_string(),
            field(&mut document, "a", "geometry").clone(),
        )];
        let change = NodeChange {
            id: "a".to_string(),
            fields: fields.into_iter().collect(),
        };
        session.patch(1, 2, SIZE, SIZE, SHAPES, &[change]).unwrap();
        assert_same(&session, &document, None);
        let full = open(&document, None);
        assert_eq!(
            session.scene().unwrap().layout_content_hash,
            full.scene().unwrap().layout_content_hash
        );
    }

    #[test]
    fn anything_but_a_free_move_is_left_to_the_ordinary_patch() {
        let try_with = |edit: &dyn Fn(&mut Value), id: &str| {
            let mut document = document();
            edit(&mut document);
            let mut session = open(&document, None);
            let before = session.scene().unwrap().clone();
            let moved = step(&mut session, &mut document, &[id], (5.0, 5.0));
            assert_eq!(
                session.scene().unwrap(),
                &before,
                "a refusal changes nothing"
            );
            moved
        };
        let turn = |id: &'static str| {
            move |document: &mut Value| field(document, id, "geometry")["rotation"] = json!(30.0)
        };
        assert!(try_with(&|_| {}, "a").is_none(), "the row places it");
        assert!(
            try_with(&turn("card"), "words").is_none(),
            "in a turned frame"
        );
        assert!(
            try_with(&turn("over"), "card").is_none(),
            "with a turned layer in it"
        );
        let blur = json!({"blur": {"kind": "background", "radius": 6.0}});
        assert!(
            try_with(&|d| *field(d, "loose", "surface") = blur.clone(), "card").is_none(),
            "a layer elsewhere draws what is under it"
        );

        let mut session = open(&document(), None);
        let wide = json!({"x": 1.0, "y": 2.0, "width": 90.0, "height": 40.0, "rotation": 0.0});
        for id in ["row", "label"] {
            let change = NodeChange {
                id: id.to_string(),
                fields: [("geometry".to_string(), wide.clone())]
                    .into_iter()
                    .collect(),
            };
            let moved = session.move_layers(1, 1, SIZE, SIZE, SHAPES, &[change]);
            assert!(moved.is_none(), "what is in {id} depends on its size");
        }
        let change = |fields: Value| NodeChange {
            id: "loose".to_string(),
            fields: fields.as_object().unwrap().clone(),
        };
        let geometry = |width: f32| json!({"x": 1.0, "y": 2.0, "width": width, "height": 40.0, "rotation": 0.0});
        for fields in [
            json!({"geometry": geometry(20_000.0)}),
            json!({"geometry": geometry(60.0), "name": "other"}),
            json!({"visible": false}),
        ] {
            assert!(
                session
                    .move_layers(1, 1, SIZE, SIZE, SHAPES, &[change(fields)])
                    .is_none()
            );
        }
        let fields = json!({"geometry": geometry(60.0)});
        assert!(
            session
                .move_layers(2, 2, SIZE, SIZE, SHAPES, &[change(fields)])
                .is_none(),
            "another revision"
        );
    }
}
