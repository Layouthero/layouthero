// Synthetic documents shared by the RS18–RS20 tests. No real user content.
import { toJson, type Document, type Id, type Node } from "@layouthero/core";

const id = (value: string): Id => ({ value });

function node(idValue: string, kind: Node["kind"], parent: string | null, children: string[], x: number): Node {
  return {
    id: id(idValue),
    kind,
    name: idValue,
    parent_id: parent ? id(parent) : null,
    children: children.map(id),
    visible: true,
    locked: false,
    geometry: { x, y: 24, width: 120, height: 64, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

/** Two pages (page-1 with box-1, page-2 with box-2) so the active page can be restored. */
export function makeRsDocument(title = "RS fixture", x = 20): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-rs"),
      project_id: id("proj-rs"),
      title,
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [
        {
          id: id("page-1"),
          name: "Page 1",
          nodes: [node("root-1", "frame", null, ["box-1"], 0), node("box-1", "rect", "root-1", [], x)],
          ordered_root_ids: [id("root-1")],
        },
        {
          id: id("page-2"),
          name: "Page 2",
          nodes: [node("root-2", "frame", null, ["box-2"], 0), node("box-2", "rect", "root-2", [], 60)],
          ordered_root_ids: [id("root-2")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

export function makeRsDocumentJson(title = "RS fixture", x = 20): string {
  return toJson(makeRsDocument(title, x));
}

/** Format-0 project JSON (older data version). */
export function makeLegacyV0Json(title: string): string {
  const raw = JSON.parse(makeRsDocumentJson(title)) as { manifest: Record<string, unknown> };
  raw.manifest.format_version = 0;
  return JSON.stringify(raw);
}
