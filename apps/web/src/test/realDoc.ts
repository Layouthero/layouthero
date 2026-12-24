// Small documents for the *.real.browser tests.
import { FORMAT_VERSION, PINNED_FONT_ID, parseId, type Component, type Document, type Node } from "@layouthero/core";

type Box = [x: number, y: number, width: number, height: number];

/** One layer: its id is its name; `inside` is the name of its parent. */
export function layer(kind: Node["kind"], name: string, [x, y, width, height]: Box, extra: Partial<Node> & { inside?: string; rgb?: [number, number, number] } = {}): Node {
  const { inside, rgb, ...rest } = extra;
  return {
    id: parseId(name),
    kind,
    name,
    parent_id: inside ? parseId(inside) : null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint: rgb ? { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 } : { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    geometry: { x, y, width, height, rotation: 0 },
    ...rest,
  } as Node;
}

export const words = (characters: string, font_size = 16) => ({ text: { characters, font_size, font_id: PINNED_FONT_ID } });

/** A document with one page per list of layers; children follow the order of the list. */
export function documentOf(title: string, pages: Node[][], components: Component[] = [], tokens: Document["tokens"] = []): Document {
  const iso = "2026-12-22T08:00:00.000Z";
  for (const nodes of pages) {
    for (const node of nodes) {
      if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
    }
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc"),
      project_id: parseId("project"),
      title,
      created_at: iso,
      updated_at: iso,
      pages: pages.map((nodes, index) => ({
        id: parseId(`page-${index + 1}`),
        name: `Page ${index + 1}`,
        nodes,
        ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id),
      })),
      active_branch: null,
      revision: 1,
    },
    tokens,
    components,
  };
}
