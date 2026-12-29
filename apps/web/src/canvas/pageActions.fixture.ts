import { parseDocumentJson, type Document } from "@layouthero/core";

const layer = (layerId: string, extra: Record<string, unknown> = {}) => ({
  id: layerId, parent_id: null, name: layerId, kind: "frame", visible: true, locked: false, children: [],
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
  layout: "none", paint: "none", component_ref: null, overrides: {}, semantic_role: null, asset_ref: null, ...extra,
});

/** Page A: two linked screens in a section, a group of two, a locked layer. Page B: one screen. Page C: empty. */
export function pageActionDocument(): Document {
  const page = (pageId: string, name: string, nodes: ReturnType<typeof layer>[], extra: Record<string, unknown> = {}) => ({
    id: pageId, name, nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id), ...extra,
  });
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Pages", revision: 1, created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      required_features: ["prototype.1"],
      pages: [
        page("p-a", "Home", [
          layer("start", { name: "Start" }),
          layer("next", { name: "Next", geometry: { x: 200, y: 0, width: 100, height: 100, rotation: 0 } }),
          layer("group", { kind: "group", children: ["one", "two"], geometry: { x: 0, y: 200, width: 60, height: 20, rotation: 0 } }),
          layer("one", { kind: "rect", parent_id: "group", geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } }),
          layer("two", { kind: "rect", parent_id: "group", geometry: { x: 40, y: 0, width: 20, height: 20, rotation: 0 } }),
          layer("pinned", { name: "Pinned", locked: true, geometry: { x: 400, y: 0, width: 10, height: 10, rotation: 0 } }),
        ], {
          sections: [{ id: "sec", name: "Flow", frame_ids: ["start", "next"] }],
          prototype: {
            start_frame_id: "start",
            links: [
              { id: "l1", source_node_id: "start", trigger: "click", target_frame_id: "next" },
              { id: "l2", source_node_id: "gone", trigger: "click", target_frame_id: "next" },
            ],
          },
        }),
        page("p-b", "Other", [layer("there", { geometry: { x: 1000, y: 1000, width: 10, height: 10, rotation: 0 } })]),
        page("p-c", "Empty", []),
      ],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}
