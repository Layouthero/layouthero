// V5-F11: layers move to another page (`MoveNodeToPage`). The cases are read by the native core too
// (benchmarks/native/commands/tests/page_move.rs).
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/page-move-cases.json";
import { DocumentStore, parseDocumentJson, type Document, type Node, type Operation, type Page } from "./index";

function load(): Document {
  const parsed = parseDocumentJson(JSON.stringify(cases.document));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const row = (node: Node) => [
  node.id.value, node.parent_id?.value ?? null, node.geometry.x, node.geometry.y, node.geometry.width, node.geometry.height,
  ...node.size_mode,
];

const state = (page: Page) => ({
  id: page.id.value,
  roots: page.ordered_root_ids.map((id) => id.value),
  layers: page.nodes.map(row),
  sections: Object.fromEntries((page.sections ?? []).map((s) => [s.id.value, s.frame_ids.map((id) => id.value)])),
  start: page.prototype?.start_frame_id?.value ?? null,
  links: Object.fromEntries((page.prototype?.links ?? []).map((l) => [l.id.value, [l.source_node_id.value, l.target_frame_id.value]])),
  ...(page.nodes.some((node) => node.width_overrides?.length) ? { overrides: Object.fromEntries(page.nodes.filter((node) => node.width_overrides?.length).map((node) => [node.id.value, node.width_overrides])) } : {}),
});

const layer = (document: Document, id: string): Node => document.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id.value === id)!;

function apply(store: DocumentStore, operations: unknown) {
  return store.applyBatch({ expected_revision: store.getRevision(), operations: operations as Operation[] });
}

describe("MoveNodeToPage", () => {
  for (const item of cases.cases) {
    it(item.name, () => {
      const document = load();
      for (const [id, degrees] of Object.entries("turn" in item ? item.turn! : {})) layer(document, id).geometry.rotation = degrees!;
      const store = new DocumentStore({ document });
      const before = JSON.stringify(store.getDocument().manifest.pages);
      const result = apply(store, item.operations);
      if ("error" in item) {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message.toLowerCase()).toContain(item.error!.toLowerCase());
        expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
        return;
      }
      expect(result).toMatchObject({ ok: true });
      expect(store.getDocument().manifest.pages.map(state)).toEqual(item.pages);
      for (const [id, degrees] of Object.entries("rotations" in item ? item.rotations! : {})) expect(layer(store.getDocument(), id).geometry.rotation).toBe(degrees);
      // One undo step brings both pages back as they were.
      expect(store.undo().ok).toBe(true);
      expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
    });
  }

  it("keeps the ids and every field of the moved layers, so a component source stays the source", () => {
    const document = load();
    const holder = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "holder")! as Node & Record<string, unknown>;
    holder.children = [];
    document.manifest.pages[0]!.nodes = document.manifest.pages[0]!.nodes.filter((node) => node.id.value !== "held");
    holder.opacity = 0.5;
    holder.guides = [{ id: { value: "own" }, axis: "x", position: 3 }];
    const store = new DocumentStore({ document });
    const before = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "holder")!;
    expect(apply(store, [{ kind: "MoveNodeToPage", id: { value: "holder" }, page_id: { value: "p-b" } }])).toMatchObject({ ok: true });
    const after = store.getDocument().manifest.pages[1]!.nodes.find((node) => node.id.value === "holder")!;
    expect({ ...after, geometry: before.geometry }).toEqual(before);
  });
});
