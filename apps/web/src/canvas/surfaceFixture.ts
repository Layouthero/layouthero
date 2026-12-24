// Shared fixtures for the ED21–ED35 surface UI tests.
import type { Document, Node } from "@layouthero/core";

export function makeSurfaceNode(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: { value: id },
    kind: extra.kind ?? "rect",
    name: extra.name ?? id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1_000_000_000, 1_000_000_000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

export function makeSurfaceDocument(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: { value: "doc-surface-ui" },
      project_id: { value: "proj-surface-ui" },
      title: "Surface UI",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
      pages: [
        {
          id: { value: "page-1" },
          name: "Page",
          nodes,
          ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}
