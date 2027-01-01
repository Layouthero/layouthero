//! The required features added since V4.0, one entry each. Their detection looks at page layers,
//! component layers, library release snapshots and, for what is kept beside them, the document. The names of V4.0 are not here: release
//! snapshots were never looked at for them, and doing it now would change the bytes of old documents.
//! Mirrors `addedFeatures.ts`.

use crate::{
    Component, Document, Node, editor_fields, elements, export_settings, paint_fields,
    project_fonts, reading, variable_features,
};

pub(crate) struct AddedFeature {
    pub(crate) name: &'static str,
    /// Whether a layer needs the name.
    pub(crate) node: fn(&Node) -> bool,
    /// Whether a component needs the name, apart from its layers.
    pub(crate) component: fn(&Component) -> bool,
    /// Whether the document needs the name by a list of its own.
    pub(crate) document: fn(&Document) -> bool,
}

pub(crate) const ADDED_FEATURES: &[AddedFeature] = &[
    AddedFeature {
        name: crate::TEXT_SPACING_FEATURE,
        node: crate::text_paragraph::node_uses_text_spacing,
        component: crate::text_paragraph::component_uses_text_spacing,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_OPACITY_FEATURE,
        node: crate::opacity::node_uses_opacity,
        component: crate::opacity::component_uses_opacity,
        document: |_| false,
    },
    AddedFeature {
        name: "fonts.project.1",
        node: project_fonts::node_names_project_face,
        component: project_fonts::component_names_project_face,
        // Text styles name a family of this list, so they need no look of their own.
        document: project_fonts::document_has_fonts,
    },
    AddedFeature {
        name: crate::TEXT_RUNS_FEATURE,
        node: crate::text_runs::node_uses_text_runs,
        component: crate::text_runs::component_uses_text_runs,
        document: |_| false,
    },
    AddedFeature {
        name: crate::TEXT_LAYOUT_FEATURE,
        node: crate::text_layout::node_uses_text_layout,
        component: crate::text_layout::component_uses_text_layout,
        document: |_| false,
    },
    AddedFeature {
        name: crate::TEXT_LISTS_FEATURE,
        node: crate::text_lists::node_uses_text_lists,
        component: crate::text_lists::component_uses_text_lists,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_STROKES_FEATURE,
        node: paint_fields::node_uses_stroke_fields,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_CLIP_FEATURE,
        node: paint_fields::node_uses_clip_off,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_ON_CONTENT_FEATURE,
        node: paint_fields::node_uses_on_content,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAGE_CANVAS_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: paint_fields::document_uses_canvas_color,
    },
    AddedFeature {
        name: crate::PAINT_TEXT_EFFECTS_FEATURE,
        node: paint_fields::node_uses_text_effects,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_BLEND_FEATURE,
        node: paint_fields::node_uses_added_blend,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::PAINT_EFFECTS_FEATURE,
        node: paint_fields::node_uses_added_effects,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::icons::ICONS_FEATURE,
        node: crate::icons::node_uses_icons,
        component: crate::icons::component_uses_icons,
        document: |_| false,
    },
    AddedFeature {
        name: crate::TOKEN_TYPES_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: variable_features::document_uses_variable_types,
    },
    AddedFeature {
        name: crate::TOKEN_BINDINGS_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: variable_features::document_uses_variable_bindings,
    },
    AddedFeature {
        name: crate::TOKEN_LIBRARY_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: crate::token_library::document_uses_token_library,
    },
    AddedFeature {
        name: crate::TOKEN_TYPES_2_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: variable_features::document_uses_token_types_2,
    },
    AddedFeature {
        name: crate::TOKEN_BINDINGS_3_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: variable_features::document_uses_token_bindings_3,
    },
    AddedFeature {
        name: "tokens.modes.2",
        node: |node| !node.modes.is_empty(),
        component: paint_fields::no_component_field,
        document: crate::modes::document_uses_modes,
    },
    AddedFeature {
        name: "tokens.bindings.4",
        node: |node| !node.variant_tokens.is_empty(),
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: "styles.saved.1",
        node: |node| node.style.is_some() || node.effect_style.is_some(),
        component: paint_fields::no_component_field,
        document: |document| !document.styles.is_empty(),
    },
    // A style that holds corners: an older build would drop them, so it refuses the document.
    AddedFeature {
        name: "styles.corners.1",
        node: |_| false,
        component: paint_fields::no_component_field,
        document: |document| document.styles.iter().any(|style| style.corners.is_some()),
    },
    AddedFeature {
        name: crate::component_properties::COMPONENT_PROPERTIES_2_FEATURE,
        node: |_| false,
        component: crate::component_properties::component_uses_properties_2,
        document: |_| false,
    },
    AddedFeature {
        name: crate::slots::COMPONENT_SLOTS_2_FEATURE,
        node: crate::slots::node_has_slot,
        component: crate::slots::component_uses_slot_ids,
        document: |_| false,
    },
    // Sets stand beside the components: the live list and the list a library release recorded.
    AddedFeature {
        name: crate::component_sets::COMPONENT_SETS_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: crate::component_sets::document_uses_component_sets,
    },
    AddedFeature {
        name: "components.overrides.2",
        node: |node| {
            node.overrides.keys().any(|key| {
                let last = key.rsplit('/').next().unwrap_or(key);
                const SUFFIXES: &[&str] = &[
                    "surface.fills",
                    "surface.strokes",
                    "surface.shadows",
                    "surface.blur",
                    "surface.more_blur",
                    "asset_ref",
                    "style",
                    "effect_style",
                ];
                SUFFIXES.contains(&last)
                    || SUFFIXES
                        .iter()
                        .any(|suffix| last.ends_with(&format!(".{suffix}")))
            })
        },
        component: |component| !component.locked_overrides.is_empty(),
        document: |_| false,
    },
    AddedFeature {
        name: "components.follow.1",
        node: |_| false,
        component: |component| component.update_by_hand,
        document: |_| false,
    },
    AddedFeature {
        name: crate::own_size::OWN_SIZE_FEATURE,
        node: |node| !crate::own_size::follows_both(&node.own_size),
        component: |_| false,
        document: |_| false,
    },
    AddedFeature {
        name: crate::component_description::COMPONENT_DESCRIPTION_FEATURE,
        node: |_| false,
        component: crate::component_description::component_uses_description,
        document: |_| false,
    },
    // One axis of a set may name the looks of a control.
    AddedFeature {
        name: crate::component_sets::COMPONENT_STATES_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: crate::component_sets::document_uses_component_states,
    },
    // A set may name the axis that follows the width.
    AddedFeature {
        name: crate::component_sets::WIDTH_VARIANT_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: crate::component_sets::document_uses_width_variant,
    },
    AddedFeature {
        name: crate::TEXT_EMOJI_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: crate::script_fonts::document_uses_emoji_font,
    },
    AddedFeature {
        name: crate::TEXT_CJK_FEATURE,
        node: crate::text_paragraph::node_uses_text_language,
        component: crate::text_paragraph::component_uses_text_language,
        document: |document| crate::script_fonts::document_cjk_language(document).is_some(),
    },
    AddedFeature {
        name: crate::TEXT_CHINESE_FEATURE,
        node: crate::text_paragraph::node_uses_chinese,
        component: crate::text_paragraph::component_uses_chinese,
        document: |document| {
            crate::script_fonts::document_cjk_language(document)
                .is_some_and(crate::TextLanguage::is_chinese)
                || crate::text_paragraph::values_of_language_properties_use_chinese(
                    components_of(document),
                    nodes_of(document),
                )
        },
    },
    AddedFeature {
        name: crate::ANIMATED_PICTURES_FEATURE,
        node: |_| false,
        component: paint_fields::no_component_field,
        document: |document| {
            document
                .animated_pictures
                .as_ref()
                .is_some_and(|list| !list.is_empty())
                || document.library.as_ref().is_some_and(|library| {
                    library
                        .releases
                        .iter()
                        .any(|release| !release.animated_pictures.is_empty())
                })
        },
    },
    AddedFeature {
        name: export_settings::EXPORT_SETTINGS_FEATURE,
        node: |node| node.export_settings.is_some(),
        component: paint_fields::no_component_field,
        document: export_settings::document_uses_export_settings,
    },
    AddedFeature {
        name: editor_fields::GUIDES_FEATURE,
        node: editor_fields::node_uses_guides,
        component: paint_fields::no_component_field,
        document: editor_fields::document_uses_page_guides,
    },
    AddedFeature {
        name: crate::grid_tracks::GRID_TRACKS_FEATURE,
        node: crate::grid_tracks::node_uses_grid_tracks,
        component: crate::grid_tracks::component_uses_grid_tracks,
        document: |_| false,
    },
    AddedFeature {
        name: elements::EXPORT_ELEMENTS_FEATURE,
        node: elements::node_uses_element,
        component: paint_fields::no_component_field,
        document: |_| false,
    },
    AddedFeature {
        name: crate::links::LINKS_SITE_FEATURE,
        node: crate::links::node_uses_site_link,
        component: crate::links::component_uses_site_link,
        document: |_| false,
    },
    AddedFeature {
        name: crate::site_search::SITE_SEARCH_FEATURE,
        node: |_| false,
        component: |_| false,
        document: crate::site_search::document_uses_site_search,
    },
    AddedFeature {
        name: crate::site_files::SITE_FILES_FEATURE,
        node: |_| false,
        component: |_| false,
        document: crate::site_files::document_uses_site_files,
    },
    AddedFeature {
        name: reading::EXPORT_READING_FEATURE,
        node: reading::node_uses_accessibility,
        component: paint_fields::no_component_field,
        document: reading::document_uses_language,
    },
    AddedFeature {
        name: crate::shapes::SHAPES_FEATURE,
        node: crate::shapes::node_uses_shapes,
        component: crate::shapes::component_uses_shapes,
        document: crate::shapes::document_uses_shapes,
    },
    AddedFeature {
        name: crate::path_box::PATH_BOX_FEATURE,
        node: crate::path_box::node_uses_path_box,
        component: crate::path_box::component_uses_path_box,
        document: |_| false,
    },
];

/// The components of a document, those of releases too.
fn components_of(document: &Document) -> impl Iterator<Item = &Component> {
    document.components.iter().chain(
        document
            .library
            .iter()
            .flat_map(|library| library.releases.iter())
            .flat_map(|release| release.components.iter()),
    )
}

/// Every layer of pages and components.
fn nodes_of(document: &Document) -> impl Iterator<Item = &Node> {
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .chain(components_of(document).flat_map(|component| component.nodes.iter()))
}

/// The names of `added` that the content of `document` needs.
pub(crate) fn features_of(document: &Document, added: &[AddedFeature]) -> Vec<&'static str> {
    added
        .iter()
        .filter(|feature| {
            (feature.document)(document)
                || nodes_of(document).any(|node| (feature.node)(node))
                || components_of(document).any(|component| (feature.component)(component))
        })
        .map(|feature| feature.name)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::from_json;
    use serde_json::{Value, json};

    const PROBE: &[AddedFeature] = &[AddedFeature {
        name: "probe.1",
        node: |node| node.name == "probe",
        component: |component| component.name == "probe",
        document: |document| document.manifest.title == "probe",
    }];

    fn minimal() -> Value {
        serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap()
    }

    fn found(doc: &Value) -> Vec<&'static str> {
        features_of(&from_json(&doc.to_string()).unwrap(), PROBE)
    }

    /// The minimal document with a component in a release snapshot only.
    fn with_release(component_name: &str, node_name: &str) -> Value {
        let mut doc = minimal();
        let mut node = doc["manifest"]["pages"][0]["nodes"][0].clone();
        node["name"] = json!(node_name);
        let component = json!({
            "id": "component-1", "name": component_name, "root_node_id": node["id"],
            "nodes": [node], "overrides_whitelist": []
        });
        doc["library"] = json!({"releases": [{
            "version": "1.0.0", "content_hash": "0",
            "manifest": {"version": "1.0.0", "content_hash": "0", "components": [], "contract_changes": []},
            "components": [component]
        }]});
        doc
    }

    #[test]
    fn page_layers_and_release_snapshots_are_looked_at() {
        assert_eq!(found(&minimal()), [""; 0]);
        let mut page = minimal();
        page["manifest"]["pages"][0]["nodes"][0]["name"] = json!("probe");
        assert_eq!(found(&page), ["probe.1"]);
        assert_eq!(found(&with_release("card", "probe")), ["probe.1"]);
        assert_eq!(found(&with_release("probe", "card")), ["probe.1"]);
        assert!(found(&with_release("card", "card")).is_empty());
        let mut whole = minimal();
        whole["manifest"]["title"] = json!("probe");
        assert_eq!(found(&whole), ["probe.1"]);
    }

    /// The Web test "names each where it is used" holds the same cases.
    #[test]
    fn names_of_modes_styles_and_chosen_variants() {
        let names = ["tokens.modes.2", "tokens.bindings.4", "styles.saved.1"];
        let needs = |change: &dyn Fn(&mut Value)| {
            let mut doc = minimal();
            change(&mut doc);
            let mut found = features_of(&from_json(&doc.to_string()).unwrap(), ADDED_FEATURES);
            found.retain(|name| names.contains(name));
            found
        };
        let node = |field: &'static str, value: Value| {
            move |doc: &mut Value| doc["manifest"]["pages"][0]["nodes"][0][field] = value.clone()
        };
        assert_eq!(needs(&node("modes", json!({"c": "m"}))), ["tokens.modes.2"]);
        assert_eq!(
            needs(&node("variant_tokens", json!({"size": "t"}))),
            ["tokens.bindings.4"]
        );
        assert_eq!(needs(&node("style", json!("s"))), ["styles.saved.1"]);
        assert_eq!(needs(&node("effect_style", json!("s"))), ["styles.saved.1"]);
        assert_eq!(
            needs(&|doc| doc["manifest"]["pages"][0]["modes"] = json!({"c": "m"})),
            ["tokens.modes.2"]
        );
        assert_eq!(
            needs(&|doc| doc["token_collections"] =
                json!([{"id": "c", "name": "C", "modes": [{"id": "m", "name": "M"}]}])),
            ["tokens.modes.2"]
        );
        assert_eq!(needs(&node("modes", json!({}))), [""; 0]);
        assert_eq!(needs(&node("variant_tokens", json!({}))), [""; 0]);
    }

    /// 0.3.6 "change once": `update_by_hand` names `components.follow.1`.
    #[test]
    fn names_update_by_hand() {
        let mut doc = minimal();
        let mut node = doc["manifest"]["pages"][0]["nodes"][0].clone();
        node["name"] = json!("card-root");
        doc["components"] = json!([{
            "id": "component-1", "name": "card", "root_node_id": node["id"],
            "nodes": [node], "overrides_whitelist": [], "update_by_hand": true
        }]);
        let mut found = features_of(&from_json(&doc.to_string()).unwrap(), ADDED_FEATURES);
        found.retain(|name| *name == "components.follow.1");
        assert_eq!(found, ["components.follow.1"]);
    }

    /// The Web test "own look on an instance" holds the same cases.
    #[test]
    fn names_of_own_look_keys_and_locks() {
        let needs = |change: &dyn Fn(&mut Value)| {
            let mut doc = minimal();
            change(&mut doc);
            let mut found = features_of(&from_json(&doc.to_string()).unwrap(), ADDED_FEATURES);
            found.retain(|name| *name == "components.overrides.2");
            found
        };
        let overrides = |overrides: Value| {
            move |doc: &mut Value| {
                doc["manifest"]["pages"][0]["nodes"][0]["overrides"] = overrides.clone()
            }
        };
        assert_eq!(
            needs(&overrides(json!({"box.surface.fills": []}))),
            ["components.overrides.2"]
        );
        assert_eq!(
            needs(&overrides(json!({"inner/box.surface.blur": null}))),
            ["components.overrides.2"]
        );
        assert_eq!(
            needs(&overrides(json!({"pic.asset_ref": "p"}))),
            ["components.overrides.2"]
        );
        assert_eq!(
            needs(&overrides(json!({"label.style": "s"}))),
            ["components.overrides.2"]
        );
        assert_eq!(needs(&overrides(json!({"box.paint": "none"}))), [""; 0]);
        assert_eq!(needs(&overrides(json!({}))), [""; 0]);
        assert_eq!(
            needs(
                &|doc| doc["components"] = json!([{"id": "c", "name": "C", "root_node_id": "n", "nodes": [], "overrides_whitelist": [], "locked_overrides": ["box.paint"]}])
            ),
            ["components.overrides.2"]
        );
        assert_eq!(
            needs(
                &|doc| doc["components"] = json!([{"id": "c", "name": "C", "root_node_id": "n", "nodes": [], "overrides_whitelist": []}])
            ),
            [""; 0]
        );
    }

    #[test]
    fn heads_away_from_a_layer_s_own_strokes_need_shapes() {
        let needs = |change: &dyn Fn(&mut Value)| {
            let mut doc = minimal();
            change(&mut doc);
            let document: Document = serde_json::from_value(doc).unwrap();
            features_of(&document, ADDED_FEATURES).contains(&"shapes.1")
        };
        let strokes = |head: bool| {
            let mut stroke = json!({
                "id": "k", "visible": true, "thickness": 2, "align": "center",
                "cap": "butt", "join": "miter", "dash": [],
                "color": {"r": 0, "g": 0, "b": 0, "a": 255}
            });
            if head {
                stroke["end_head"] = json!("arrow");
            }
            json!([stroke])
        };
        for head in [true, false] {
            let styled = needs(&|doc| {
                doc["styles"] = json!([{"id": "s", "name": "S", "kind": "appearance", "strokes": strokes(head)}]);
            });
            assert_eq!(styled, head, "a saved style");
            let overridden = needs(&|doc| {
                doc["manifest"]["pages"][0]["nodes"][0]["overrides"] =
                    json!({"layer.surface.strokes": strokes(head)});
            });
            assert_eq!(overridden, head, "an instance");
        }
    }
}
