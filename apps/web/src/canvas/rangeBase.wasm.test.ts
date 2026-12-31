/**
 * @vitest-environment node
 *
 * Switching a layout off and grouping while a narrow width range is in force: the base values stay the base ones, what
 * the range has of its own stays with the range, and nothing on the canvas moves.
 */
import { describe, expect, it } from "vitest";
import { parseId, type Document, type DocumentStore, type Layout, type Node, type Operation, type WidthOverrideSet } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { groupSelectionCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { setLayoutCommand } from "./nodeCommand.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const row: Layout = { kind: "row", gap: 8, padding, align: "start" };

function design(width: number, layer: Record<string, unknown>, range: WidthOverrideSet, frame: Record<string, unknown> = {}): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("frame", "frame", null, [50, 50, width, 200], { layout: row, ...frame })),
    add(F.leaf("a", "rect", "frame", [0, 0, 200, 30], { paint: red, ...layer })),
    add(F.leaf("b", "rect", "frame", [0, 0, 40, 20], { paint: { ...red, g: 120 } })),
    { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("narrow")], set: range },
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const percent = { size_rel: { width: { percent: 50, of: "parent" } } };
const filling = { size_mode: ["fill", "fixed"] };
const doc = (store: DocumentStore) => store.getDocument() as Document;
const node = (store: DocumentStore, id: string): Node => doc(store).manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const stored = (store: DocumentStore) => node(store, "a").width_overrides?.[0]?.set;
const sizes = (scene: ReturnType<typeof F.boxesOf>) => Object.fromEntries(["a", "b"].map((id) => {
  const box = scene.find((item) => item.id === id)!;
  return [id, [box.x, box.y, box.width, box.height].map(Math.round)];
}));

type Action = "off" | "group" | "ungroup";

async function run(action: Action, store: DocumentStore) {
  const renderer = await F.openRenderer();
  try {
    const send = (build: (document: Document, scene: ReturnType<typeof F.boxesOf>) => ReturnType<typeof setLayoutCommand> | ReturnType<typeof groupSelectionCommand>) => {
      const document = doc(store);
      const scene = F.boxesOf(renderer, document);
      const made = build(document, scene);
      if (!made.ok) throw new Error(made.message);
      expect(F.send(store, made.batch, scene).ok).toBe(true);
    };
    const before = sizes(F.boxesOf(renderer, doc(store)));
    if (action === "off") send((document, scene) => setLayoutCommand({ document, pageId: "pg", id: "frame", layout: { kind: "none" }, drawn: scene }));
    else send((document, scene) => groupSelectionCommand({ document, pageId: "pg", selection: ["a", "b"], sceneNodes: scene, makeId: () => "box" }));
    if (action === "ungroup") send((document, scene) => ungroupSelectionCommand({ document, pageId: "pg", selection: ["box"], sceneNodes: scene }));
    expect(sizes(F.boxesOf(renderer, doc(store)))).toEqual(before);
    return before;
  } finally {
    renderer.dispose();
  }
}

describe.skipIf(!F.hasWasm)("width ranges when a layout is switched off and layers are grouped", () => {
  const actions: Action[] = ["off", "group", "ungroup"];

  it.each(actions)("%s: a width of the range stays in the range, the base keeps its own", async (action) => {
    const store = design(400, {}, { size: { width: 100 } });
    const before = await run(action, store);
    expect(before["a"]![2]).toBe(100);
    expect(node(store, "a").geometry.width).toBe(200);
    expect(stored(store)).toEqual({ size: { width: 100 } });
  });

  it.each(actions)("%s: a range that fills does not give the base its width", async (action) => {
    const store = design(400, {}, { size_mode: ["fill", "fixed"] });
    const before = await run(action, store);
    expect(before["a"]![2]).toBe(332);
    expect(node(store, "a").geometry.width).toBe(200);
  });

  // A size that the range stores for a side which fills there too was never drawn.
  it.each(["off", "group"] as Action[])("%s: a size that never showed beside fill does not appear", async (action) => {
    const store = design(400, filling, { size: { width: 100 } });
    const before = await run(action, store);
    expect(before["a"]![2]).not.toBe(100);
    expect(stored(store)?.size).toBeUndefined();
  });

  it.each(actions)("%s: a size that never showed beside a percent does not appear", async (action) => {
    const store = design(400, percent, { size: { width: 100, height: 25 } });
    const before = await run(action, store);
    expect(before["a"]![2]).not.toBe(100);
    expect(stored(store)).toEqual({ size: { height: 25 } });
  });

  it.each(actions)("%s: the range's own width beside a base percent stays; the base gets the percent", async (action) => {
    const store = design(400, percent, { size_rel: null, size: { width: 100 } });
    const before = await run(action, store);
    expect(before["a"]![2]).toBe(100);
    expect(stored(store)?.size).toEqual({ width: 100 });
    // Half of what the frame has inside its padding.
    expect(node(store, "a").geometry.width).toBe(190);
  });

  it("outside the range nothing of it is touched or taken over", async () => {
    const store = design(800, {}, { size: { width: 100 } });
    const before = await run("off", store);
    expect(before["a"]![2]).toBe(200);
    expect(node(store, "a").geometry.width).toBe(200);
    expect(stored(store)).toEqual({ size: { width: 100 } });
  });

  // A percent holds in a free frame too, so a width the range stores beside it was never drawn there either.
  it("group: in a free frame a size that never showed beside a percent does not appear", async () => {
    const store = design(400, percent, { size: { width: 100 } }, { layout: { kind: "none" } });
    const before = await run("group", store);
    expect(before["a"]![2]).toBe(200);
    expect(stored(store)?.size).toBeUndefined();
  });
});
