/**
 * @vitest-environment node
 *
 * Auto layout or a grid switched off: what it placed stays where and as large as it was drawn.
 */
import { describe, expect, it } from "vitest";
import { parseId, type Document, type DocumentStore, type Layout, type Operation } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { setLayoutCommand } from "./nodeCommand.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;

function design(layout: Layout, over: Record<string, unknown> = {}, first: Record<string, unknown> = {}): DocumentStore {
  const store = F.storeOf(F.emptyDocument());
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("frame", "frame", null, [50, 50, 300, 200], { layout, ...over })),
    // Both stored in the same corner, as layers drawn into an auto layout can be.
    add(F.leaf("a", "rect", "frame", [0, 0, 60, 40], { paint: red, ...first })),
    add(F.leaf("b", "rect", "frame", [0, 0, 80, 30], { paint: { ...red, g: 120 } })),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const boxes = (scene: ReturnType<typeof F.boxesOf>) => Object.fromEntries(scene.map((box) => [box.id, [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 100) / 100)]));

describe.skipIf(!F.hasWasm)("switching auto layout or a grid off keeps the look", () => {
  const cases: Array<[string, () => DocumentStore]> = [
    ["a row", () => design({ kind: "row", gap: 8, padding, align: "center" })],
    ["a column with a layer that fills", () => design({ kind: "column", gap: 8, padding, align: "start" }, {}, { size_mode: ["fill", "fixed"] })],
    ["a row that hugs its layers", () => design({ kind: "row", gap: 8, padding, align: "start" }, { size_mode: ["hug", "hug"] })],
    ["a grid with a percent of its cell", () => design({ kind: "grid", columns: 2, gap: 10, row_gap: 10, padding, align: "start" }, {}, { size_rel: { width: { percent: 50, of: "parent" } } })],
    ["a locked layer in a row", () => {
      const store = design({ kind: "row", gap: 8, padding, align: "center" });
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: parseId("b"), patch: { locked: true } }] }).ok).toBe(true);
      return store;
    }],
  ];
  it("a frame with a percent of a wrap parent keeps its drawn size when its layout goes off", async () => {
    const renderer = await F.openRenderer();
    try {
      const store = F.storeOf(F.emptyDocument());
      const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
        add(F.leaf("wrap", "frame", null, [0, 0, 320, 220], { layout: { kind: "wrap", gap: 0, row_gap: 0, padding: { top: 8, right: 0, bottom: 4, left: 0 }, align: "end" } })),
        add(F.leaf("frame", "frame", "wrap", [6, 6, 130, 90], { layout: { kind: "column", gap: 8, padding: { top: 8, right: 0, bottom: 4, left: 8 }, align: "end" }, size_mode: ["fill", "fixed"], size_rel: { width: { percent: 45, of: "parent" } } })),
        add(F.leaf("a", "rect", "frame", [0, 0, 60, 40], { paint: red })),
      ] });
      expect(made.ok).toBe(true);
      const document = store.getDocument() as Document;
      const scene = F.boxesOf(renderer, document);
      const switched = setLayoutCommand({ document, pageId: "pg", id: "frame", layout: { kind: "none" }, drawn: scene });
      expect(switched.ok).toBe(true);
      if (!switched.ok) return;
      expect(F.send(store, switched.batch, scene).ok).toBe(true);
      expect(boxes(F.boxesOf(renderer, store.getDocument() as Document))).toEqual(boxes(scene));
      // The frame still follows its parent: only its own layout went.
      const frame = F.pageOf(store.getDocument() as Document).nodes.find((node) => node.id.value === "frame")!;
      expect(frame.size_rel).toEqual({ width: { percent: 45, of: "parent" } });
    } finally {
      renderer.dispose();
    }
  });

  it.each(cases)("%s", async (_name, make) => {
    const renderer = await F.openRenderer();
    try {
      const store = make();
      const document = store.getDocument() as Document;
      const scene = F.boxesOf(renderer, document);
      const made = setLayoutCommand({ document, pageId: "pg", id: "frame", layout: { kind: "none" }, drawn: scene });
      expect(made.ok).toBe(true);
      if (!made.ok) return;
      expect(F.send(store, made.batch, scene).ok).toBe(true);
      expect(boxes(F.boxesOf(renderer, store.getDocument() as Document))).toEqual(boxes(scene));
    } finally {
      renderer.dispose();
    }
  });
});
