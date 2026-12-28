import { describe, it, expect } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node, type Page } from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

describe("DeleteNode and prototype links", () => {
  it("keeps the link when the target is deleted, and undo brings the layer back", () => {
    const source = makeRect("src", { name: "Go" });
    const target = makeRect("dst", { kind: "frame", name: "Destination" });
    const page: Page = {
      id: parseId("p1"),
      name: "Page",
      nodes: [source, target],
      ordered_root_ids: [parseId("src"), parseId("dst")],
      prototype: {
        links: [
          { id: parseId("l1"), source_node_id: parseId("src"), trigger: "click", target_frame_id: parseId("dst") },
        ],
      },
    };
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        document_id: parseId("doc-1"),
        project_id: parseId("proj-1"),
        title: "Test",
        created_at: "2026-12-17T00:00:00Z",
        updated_at: "2026-12-17T00:00:00Z",
        pages: [page],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    };
    const store = new DocumentStore({ document });
    const deleted = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("dst") }],
    });
    expect(deleted.ok).toBe(true);
    const afterDelete = store.getDocument().manifest.pages[0]!;
    expect(afterDelete.nodes.map((n) => n.id.value)).toEqual(["src"]);
    expect(afterDelete.prototype?.links).toHaveLength(1);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    const afterUndo = store.getDocument().manifest.pages[0]!;
    expect(afterUndo.nodes.map((n) => n.id.value)).toEqual(["src", "dst"]);
    expect(afterUndo.prototype?.links).toHaveLength(1);
  });
});
