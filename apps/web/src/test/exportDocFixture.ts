// Small document for D40 code inspection tests: a frame with text children, including ids that
// collide by prefix (node-1 / node-10) and ids with characters the exporters rewrite.
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";

function node(id: string, kind: Node["kind"], name: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    ...extra,
  } as Node;
}

export const INSPECT_NODE_IDS = ["frame-1", "node-1", "node-10", "text.a:b"] as const;

export function makeInspectDocument(extraTextNodes = 0): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const frame = node("frame-1", "frame", "Karta główna", {
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    children: [
      parseId("node-1"),
      parseId("node-10"),
      parseId("text.a:b"),
      ...Array.from({ length: extraTextNodes }, (_, i) => parseId(`extra-${i}`)),
    ],
  });
  const text = (id: string, name: string, characters: string, y: number) =>
    node(id, "text", name, {
      parent_id: parseId("frame-1"),
      geometry: { x: 8, y, width: 240, height: 32, rotation: 0 },
      text: { characters, font_size: 18, font_id: "inter-regular-4.0" },
    });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-inspect"),
      project_id: parseId("proj-inspect"),
      title: "Inspect",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            frame,
            text("node-1", "Nagłówek", "Pierwszy", 8),
            text("node-10", "Podtytuł", "Drugi", 48),
            text("text.a:b", "Dziwne id", "Trzeci", 88),
            ...Array.from({ length: extraTextNodes }, (_, i) => text(`extra-${i}`, `Dodatkowy ${i}`, `Tekst ${i}`, 128 + i * 40)),
          ],
          ordered_root_ids: [parseId("frame-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}
