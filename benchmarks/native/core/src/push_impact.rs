//! The two numbers a push tells: how many other instances change, and how many keep a value of
//! their own. The TypeScript twin is `packages/core/src/pushImpact.ts`; both are held to
//! `__fixtures__/push-cases.json`.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::Value;

use crate::component_sets::components_in_use;
use crate::components::{chosen_component_id, level_values};
use crate::slots::slot_placement;
use crate::{Component, Document, Node, NodeKind};

/// One pushed value, as the count needs it.
pub struct ImpactTarget {
    pub component_id: String,
    /// The keys under which an instance of the component holds its own value of this.
    pub own_keys: Vec<String>,
    /// Whether the component shows something else once the value is written.
    pub differs: bool,
}

struct Walk<'a> {
    components: &'a [Component],
    by_id: HashMap<&'a str, &'a Component>,
    wanted: HashMap<&'a str, Vec<&'a ImpactTarget>>,
    /// Without values from outside and without content, a component counts the same wherever it
    /// stands.
    plain: HashMap<&'a str, (usize, usize)>,
    open: HashSet<&'a str>,
    /// How often a cycle was cut: a count made with a cut in it holds only where it was made.
    cuts: usize,
}

impl<'a> Walk<'a> {
    /// `(changes, keeps its own)` of one place and everything it is made of.
    fn visit(
        &mut self,
        component: &'a Component,
        values: &BTreeMap<String, Value>,
        content: &[&Node],
    ) -> (usize, usize) {
        let id = component.id.as_str();
        let reusable = content.is_empty() && values.is_empty();
        if reusable && let Some(known) = self.plain.get(id) {
            return *known;
        }
        let mut count = (0, 0);
        if let Some(here) = self.wanted.get(id) {
            let own =
                |target: &&ImpactTarget| target.own_keys.iter().any(|key| values.contains_key(key));
            if here.iter().any(|target| target.differs && !own(target)) {
                count.0 = 1;
            }
            if here.iter().any(own) {
                count.1 = 1;
            }
        }
        // A component that stands inside itself is counted once.
        self.open.insert(id);
        let before = self.cuts;
        let hidden = slot_placement(component, content).hidden;
        let inside: HashMap<&str, &Node> = component
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        for layer in &component.nodes {
            if layer.kind != NodeKind::Instance || hidden.contains(layer.id.as_str()) {
                continue;
            }
            let Some(next) = chosen_component_id(component, layer, values, self.components)
                .and_then(|next| self.by_id.get(next).copied())
            else {
                continue;
            };
            if self.open.contains(next.id.as_str()) {
                self.cuts += 1;
                continue;
            }
            let layers: Vec<&Node> = layer
                .children
                .iter()
                .filter_map(|child| inside.get(child.as_str()).copied())
                .collect();
            let below = self.visit(next, &level_values(layer, values), &layers);
            count.0 += below.0;
            count.1 += below.1;
        }
        self.open.remove(id);
        if reusable && self.cuts == before {
            self.plain.insert(id, count);
        }
        count
    }
}

/// `(changes, keeps_own)`. A place is an instance as it stands on a page: a page instance, or an
/// instance layer of a component on the way down from one. Every place counts once, whatever the
/// number of values. The pushing instance with what it is made of, and the layers on the canvas
/// that are the source of a component in `of_sources`, are not others.
#[must_use]
pub fn push_impact(
    document: &Document,
    targets: &[ImpactTarget],
    pushing_instance: &str,
    of_sources: &[&Component],
) -> (usize, usize) {
    let components = components_in_use(document);
    let mut skipped: HashSet<&str> = HashSet::new();
    for component in of_sources {
        skipped.extend(crate::component_source::source_layer_ids(
            document, component,
        ));
    }
    let mut wanted: HashMap<&str, Vec<&ImpactTarget>> = HashMap::new();
    for target in targets {
        wanted
            .entry(target.component_id.as_str())
            .or_default()
            .push(target);
    }
    let mut walk = Walk {
        components: &components,
        by_id: components
            .iter()
            .map(|component| (component.id.as_str(), component))
            .collect(),
        wanted,
        plain: HashMap::new(),
        open: HashSet::new(),
        cuts: 0,
    };
    let mut total = (0, 0);
    for page in &document.manifest.pages {
        let layers: HashMap<&str, &Node> = page
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        for node in &page.nodes {
            let id = node.id.as_str();
            if node.kind != NodeKind::Instance || id == pushing_instance || skipped.contains(id) {
                continue;
            }
            let Some(component) = node
                .component_ref
                .as_ref()
                .and_then(|id| walk.by_id.get(id.as_str()).copied())
            else {
                continue;
            };
            let content: Vec<&Node> = node
                .children
                .iter()
                .filter_map(|child| layers.get(child.as_str()).copied())
                .collect();
            let count = walk.visit(component, &node.overrides, &content);
            total.0 += count.0;
            total.1 += count.1;
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn node(id: &str, kind: &str, parent: Option<&str>, children: &[String]) -> Value {
        json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
            "visible": true, "locked": false,
            "geometry": {"x": 0, "y": 0, "width": 40, "height": 40, "rotation": 0},
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [1000, 1000],
            "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {},
            "semantic_role": null,
        })
    }

    fn instance(id: &str, component: &str, parent: Option<&str>, overrides: Value) -> Value {
        let mut out = node(id, "instance", parent, &[]);
        out["component_ref"] = json!(component);
        out["overrides"] = overrides;
        out
    }

    fn component(id: &str, nodes: Vec<Value>) -> Value {
        json!({"id": id, "name": id, "root_node_id": nodes[0]["id"], "nodes": nodes, "overrides_whitelist": []})
    }

    // Not validated on purpose: the count has to end on a document that names itself.
    fn document(components: Vec<Value>, page: Vec<Value>) -> Document {
        serde_json::from_value(json!({
            "manifest": {
                "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "Impact",
                "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
                "pages": [{"id": "page", "name": "Page",
                    "ordered_root_ids": page.iter().map(|item| item["id"].clone()).collect::<Vec<_>>(),
                    "nodes": page}],
            },
            "tokens": [],
            "components": components,
        }))
        .expect("document")
    }

    fn target(component: &str, key: &str) -> ImpactTarget {
        ImpactTarget {
            component_id: component.into(),
            own_keys: vec![key.into()],
            differs: true,
        }
    }

    #[test]
    fn ends_on_components_that_stand_inside_each_other() {
        let doc = document(
            vec![
                component(
                    "a",
                    vec![
                        node("a-root", "frame", None, &["a-b".into()]),
                        instance("a-b", "b", Some("a-root"), json!({})),
                    ],
                ),
                component(
                    "b",
                    vec![
                        node("b-root", "frame", None, &["b-a".into()]),
                        instance("b-a", "a", Some("b-root"), json!({})),
                    ],
                ),
            ],
            vec![
                instance("one", "a", None, json!({})),
                instance("two", "b", None, json!({})),
                instance("pusher", "a", None, json!({})),
            ],
        );
        assert_eq!(
            push_impact(&doc, &[target("a", "paint")], "pusher", &[]),
            (2, 0)
        );
    }

    #[test]
    fn counts_2000_instances_and_21_values_below_50_ms() {
        let layers: Vec<String> = (0..20).map(|index| format!("box-{index}")).collect();
        let mut children = layers.clone();
        children.push("card-chip".into());
        let mut nodes = vec![node("card-root", "frame", None, &children)];
        nodes.extend(
            layers
                .iter()
                .map(|id| node(id, "rect", Some("card-root"), &[])),
        );
        nodes.push(instance("card-chip", "chip", Some("card-root"), json!({})));
        // Every instance holds a value of its own, so no result can be used twice.
        let page = (0..2000)
            .map(|index| {
                let mut overrides = serde_json::Map::new();
                overrides.insert(format!("box-{}.paint", index % 20), json!("none"));
                overrides.insert("card-chip/paint".into(), json!("none"));
                instance(
                    &format!("use-{index}"),
                    "card",
                    None,
                    Value::Object(overrides),
                )
            })
            .collect();
        let doc = document(
            vec![
                component("card", nodes),
                component("chip", vec![node("chip-root", "frame", None, &[])]),
            ],
            page,
        );
        let mut targets: Vec<ImpactTarget> = layers
            .iter()
            .map(|id| target("card", &format!("{id}.paint")))
            .collect();
        targets.push(target("chip", "paint"));
        let mut times: Vec<f64> = (0..5)
            .map(|_| {
                let start = std::time::Instant::now();
                assert_eq!(push_impact(&doc, &targets, "use-0", &[]), (1999, 3998));
                start.elapsed().as_secs_f64() * 1000.0
            })
            .collect();
        times.sort_by(f64::total_cmp);
        println!(
            "push count, 2000 instances and 21 values: median {:.1} ms",
            times[2]
        );
        // The limit is for the build people use; a debug build is many times slower.
        assert!(cfg!(debug_assertions) || times[2] < 50.0, "{times:?}");
    }
}
