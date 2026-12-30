// P1-B-05, P1-B-08: what a drag does to the layer tree. The document is the real one, the boxes are what the engine reports.
import { describe, expect, it } from "vitest";
import { DocumentStore, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { boxesOf } from "../test/sceneBoxes.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { copyIds } from "./duplicate.ts";
import { reparentCommand, resolveDropTarget } from "./hierarchyCommand.ts";
import { previewDocument } from "./previewDocument.ts";
import { boundsForIds, topmostIds } from "./selection.ts";

const row = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as unknown as Node["layout"];

function setup(layers: Node[]) {
  const store = new DocumentStore({ document: documentOf("Drop", [layers]) });
  const page = () => store.getDocument().manifest.pages[0]!;
  const byId = (id: string) => page().nodes.find((node) => node.id.value === id)!;
  const box = (id: string) => boxesOf(page().nodes).find((item) => item.id === id)!;
  const childrenOf = (id: string | null) => (id === null ? page().ordered_root_ids : byId(id).children).map((child) => child.value);
  let count = 0;
  /** Drags the layers from one point of the page to another. */
  const outcome = (ids: string[], from: [number, number], to: [number, number], how: { copy?: boolean; floating?: boolean | "always" } = {}) => {
    const document = store.getDocument();
    const nodes = boxesOf(page().nodes);
    const tops = topmostIds(page(), ids);
    const finder = dropFinder(page(), nodes, tops, boundsForIds(page(), nodes, tops)!);
    return dropCommand({
      document,
      pageId: page().id.value,
      sceneNodes: nodes,
      ids,
      dx: to[0] - from[0],
      dy: to[1] - from[1],
      from: finder.frameAt(...from),
      to: finder.frameAt(...to),
      finder,
      at: { x: to[0], y: to[1] },
      floating: how.floating,
      ...(how.copy ? { copyOf: copyIds(page(), tops, () => `copy-${(count += 1)}`) } : {}),
    });
  };
  const drop = (...args: Parameters<typeof outcome>) => {
    const result = outcome(...args);
    if (!result.ok) throw new Error(result.message);
    if (result.batch.operations.length > 0) {
      const applied = applyCanvasCommand(store, result.batch);
      if (!applied.ok) throw new Error(applied.error.message);
    }
    return result;
  };
  const snapshot = () => JSON.stringify({ nodes: page().nodes, roots: page().ordered_root_ids });
  return { store, page, byId, box, childrenOf, outcome, drop, snapshot };
}

const board = () => [
  layer("frame", "Board", [100, 100, 600, 400]),
  layer("frame", "Card", [50, 50, 200, 150], { inside: "Board" }),
  layer("rect", "Dot", [10, 10, 40, 40], { inside: "Card" }),
  layer("rect", "Bar", [300, 60, 80, 20], { inside: "Board" }),
  layer("rect", "Loose", [800, 100, 50, 50]),
  layer("rect", "Other", [800, 200, 50, 50]),
];

describe("P1-B-05 a drag gives the layer the frame it was dropped in", () => {
  it("into a nested frame and out of it: parent, order and place on the page, one undo each", () => {
    const { store, byId, box, childrenOf, drop, snapshot } = setup(board());
    const before = snapshot();
    const revision = store.getRevision();
    const into = drop(["Loose"], [820, 120], [220, 220]);
    expect(into.newParent).toEqual({ id: "Card", name: "Card" });
    expect(into.target).toBe("Card");
    expect(childrenOf("Card")).toEqual(["Dot", "Loose"]);
    expect(childrenOf(null)).toEqual(["Board", "Other"]);
    expect(box("Loose")).toMatchObject({ x: 200, y: 200, width: 50, height: 50 });
    expect(store.getRevision()).toBe(revision + 1);
    const inside = snapshot();

    const out = drop(["Loose"], [220, 220], [900, 420]);
    expect(out.newParent).toMatchObject({ id: null });
    expect(byId("Loose").parent_id).toBeNull();
    expect(childrenOf(null)).toEqual(["Board", "Other", "Loose"]);
    expect(box("Loose")).toMatchObject({ x: 880, y: 400 });
    expect(store.getRevision()).toBe(revision + 2);

    expect(store.undo().ok).toBe(true);
    expect(snapshot()).toBe(inside);
    expect(store.undo().ok).toBe(true);
    expect(snapshot()).toBe(before);
    expect(store.redo().ok).toBe(true);
    expect(snapshot()).toBe(inside);
  });

  it("stays in its frame while the pointer does, also over the edge of the layer", () => {
    const { childrenOf, byId, drop } = setup(board());
    const result = drop(["Dot"], [161, 161], [340, 290]);
    expect(result.newParent).toBeNull();
    expect(childrenOf("Card")).toEqual(["Dot"]);
    expect(byId("Dot").geometry).toMatchObject({ x: 189, y: 139 });
  });

  it("several layers go together, keep their order and their places to each other", () => {
    const { box, childrenOf, drop } = setup(board());
    const start = [box("Loose"), box("Bar"), box("Other")];
    drop(["Other", "Bar", "Loose"], [820, 120], [200, 220]);
    expect(childrenOf("Card")).toEqual(["Dot", "Bar", "Loose", "Other"]);
    for (const [index, id] of ["Loose", "Bar", "Other"].entries()) {
      expect(box(id)).toMatchObject({ x: start[index]!.x - 620, y: start[index]!.y + 100 });
    }
  });

  it("a layer goes with the dragged frame it lies in, and a frame does not take in itself", () => {
    const { box, childrenOf, drop } = setup(board());
    const result = drop(["Card", "Dot"], [300, 280], [320, 300]);
    expect(result.newParent).toBeNull();
    expect(childrenOf("Card")).toEqual(["Dot"]);
    expect(box("Card")).toMatchObject({ x: 170, y: 170 });
    expect(box("Dot")).toMatchObject({ x: 180, y: 180 });
  });

  it("passes over locked, hidden and too small frames, and refuses a locked layer", () => {
    for (const extra of [{ locked: true }, { visible: false }]) {
      const layers = board();
      Object.assign(layers[1]!, extra);
      const { byId, drop } = setup(layers);
      drop(["Loose"], [820, 120], [220, 220]);
      expect(byId("Loose").parent_id?.value).toBe("Board");
    }
    const layers = board();
    layers[4]!.geometry = { ...layers[4]!.geometry, width: 260, height: 200 };
    const { byId, drop, outcome } = setup(layers);
    drop(["Loose"], [820, 120], [220, 220]);
    expect(byId("Loose").parent_id?.value).toBe("Board");
    const shut = board();
    shut[4]!.locked = true;
    expect(setup(shut).outcome(["Loose"], [820, 120], [220, 220]).ok).toBe(false);
    expect(outcome(["Loose", "Other"], [820, 220], [820, 230]).ok).toBe(true);
  });

  // V5-F11: a drag of several takes the others along and leaves a locked one, as the arrow keys do.
  it.each([false, true])("leaves a locked layer of a dragged selection where it is (copy: %s)", (copy) => {
    const layers = board();
    layers[5]!.locked = true;
    const { byId, childrenOf, drop } = setup(layers);
    const result = drop(["Loose", "Other"], [820, 120], [830, 130], { copy });
    expect(result.leftOut).toBe(1);
    expect(byId("Other").geometry).toMatchObject({ x: 800, y: 200 });
    expect(result.selection).toEqual([copy ? "copy-1" : "Loose"]);
    expect(childrenOf(null)).toHaveLength(copy ? 4 : 3);
    expect(byId(result.selection[0]!).geometry).toMatchObject({ x: 810, y: 110 });
  });

  it("a turned frame: the layer keeps its place and its angle on the page", () => {
    const layers = board();
    layers[1]!.geometry = { ...layers[1]!.geometry, rotation: 90 };
    const { store, byId, outcome } = setup(layers);
    // The card turns around its middle, 250,225 on the page.
    const result = outcome(["Loose"], [825, 125], [250, 225]);
    if (!result.ok) throw new Error(result.message);
    expect(applyCanvasCommand(store, result.batch).ok).toBe(true);
    expect(byId("Loose").parent_id?.value).toBe("Card");
    expect(byId("Loose").geometry).toEqual({ x: 75, y: 50, width: 50, height: 50, rotation: -90 });
  });

  it("a part of a boolean shape stays its part", () => {
    const layers = board();
    layers[1]!.surface = { boolean: { op: "union", argument_ids: ["Dot"] } } as unknown as Node["surface"];
    const { byId, outcome } = setup(layers);
    const result = outcome(["Dot"], [165, 165], [820, 420]);
    expect(result.ok && result.newParent).toBeNull();
    expect(byId("Dot").parent_id?.value).toBe("Card");
  });
});

describe("P1-B-05 frames that put their layers in order", () => {
  const flow = () => [
    layer("frame", "Bar", [0, 0, 400, 100], { layout: row }),
    layer("rect", "A", [0, 0, 60, 60], { inside: "Bar" }),
    layer("rect", "B", [0, 0, 60, 60], { inside: "Bar" }),
    layer("rect", "C", [0, 0, 60, 60], { inside: "Bar" }),
    layer("rect", "Loose", [500, 0, 40, 40]),
  ];

  it("a drag in the row changes the order, and the line shows the place", () => {
    const { byId, childrenOf, drop } = setup(flow());
    const geometry = byId("A").geometry;
    // A lies at 10..70, B at 80..140, C at 150..210.
    const result = drop(["A"], [40, 40], [145, 40]);
    expect(result.newParent).toBeNull();
    expect(result.target).toBe("Bar");
    expect(result.line).toEqual({ x0: 145, y0: 10, x1: 145, y1: 90 });
    expect(childrenOf("Bar")).toEqual(["B", "A", "C"]);
    expect(byId("A").geometry).toEqual(geometry);
    drop(["A"], [100, 40], [390, 40]);
    expect(childrenOf("Bar")).toEqual(["B", "C", "A"]);
    expect(drop(["A"], [100, 40], [390, 40]).batch.operations).toEqual([]);
  });

  it("a layer from outside gets the place under the pointer", () => {
    const { childrenOf, drop } = setup(flow());
    drop(["Loose"], [520, 20], [90, 40]);
    expect(childrenOf("Bar")).toEqual(["A", "Loose", "B", "C"]);
  });

  it("a layer that filled its parent leaves with the size it had, and a pinned one without its pin", () => {
    const layers = flow();
    layers[1]!.size_mode = ["fill", "fixed"];
    layers[2]!.placement = { x: { kind: "end", offset: 5 }, y: { kind: "start", offset: 5 } } as Node["placement"];
    layers[2]!.geometry = { ...layers[2]!.geometry, x: 335, y: 5 };
    const { byId, drop } = setup(layers);
    drop(["A"], [40, 40], [600, 340]);
    expect(byId("A")).toMatchObject({ parent_id: null, size_mode: ["fixed", "fixed"], geometry: { x: 570, y: 310, width: 60, height: 60 } });
    drop(["B"], [350, 40], [330, 50]);
    expect(byId("B").placement).toEqual({ x: { kind: "end", offset: 25 }, y: { kind: "start", offset: 15 } });
    drop(["B"], [350, 40], [600, 240]);
    expect(byId("B").placement ?? null).toBeNull();
    expect(byId("B").parent_id).toBeNull();
  });

  it("a layer with a percent of its parent leaves with the size it had, also as a copy", () => {
    const layers = flow();
    layers[1]!.size_rel = { width: { percent: 50, of: "parent" }, height: { percent: 50, of: "main_frame" } };
    const { byId, drop, page } = setup(layers);
    const stays = drop(["A"], [40, 40], [90, 40]);
    expect(stays.ok && stays.batch.operations.some((operation) => operation.kind === "SetLayoutItem")).toBe(false);
    drop(["A"], [40, 40], [600, 340], { copy: true });
    expect(page().nodes.find((node) => node.id.value.startsWith("copy-"))).not.toHaveProperty("size_rel");
    drop(["A"], [40, 40], [600, 340]);
    expect(byId("A")).toMatchObject({ parent_id: null, geometry: { width: 60, height: 60 } });
    expect(byId("A").size_rel).toBeUndefined();
  });

  it("during the drag the layer stays under the pointer, on top of the page", () => {
    const { childrenOf, outcome, store } = setup(flow());
    const result = outcome(["Loose"], [520, 20], [90, 40], { floating: true });
    if (!result.ok) throw new Error(result.message);
    expect(result.line).not.toBeNull();
    const shown = previewDocument(store.getDocument(), store.getDocument().manifest.pages[0]!.id.value, result.batch.operations)!;
    expect(shown.manifest.pages[0]!.ordered_root_ids.map((id) => id.value)).toEqual(["Bar", "Loose"]);
    expect(shown.manifest.pages[0]!.nodes.find((node) => node.id.value === "Loose")!.geometry).toMatchObject({ x: 70, y: 20 });
    expect(childrenOf("Bar")).toEqual(["A", "B", "C"]);
  });

  it("on a large page the picture keeps the layer on top of the page over every frame, and names the same target", () => {
    const { outcome, store } = setup(board());
    const shownAt = (to: [number, number], how: { copy?: boolean } = {}) => {
      const [picture, edit] = [outcome(["Dot"], [165, 165], to, { ...how, floating: "always" }), outcome(["Dot"], [165, 165], to, how)];
      if (!picture.ok || !edit.ok) throw new Error("refused");
      expect(picture.target).toBe(edit.target);
      expect(picture.newParent).toEqual(edit.newParent);
      const shown = previewDocument(store.getDocument(), store.getDocument().manifest.pages[0]!.id.value, picture.batch.operations)!;
      const page = shown.manifest.pages[0]!;
      const layer = page.nodes.find((node) => node.id.value === picture.selection[0])!;
      expect(layer.parent_id ?? null).toBeNull();
      expect(page.ordered_root_ids.at(-1)!.value).toBe(picture.selection[0]);
      return layer.geometry;
    };
    // Over its own frame, over the page and as a copy: always where the pointer holds it.
    expect(shownAt([175, 170])).toMatchObject({ x: 170, y: 165, width: 40, height: 40 });
    expect(shownAt([900, 700])).toMatchObject({ x: 895, y: 695, width: 40, height: 40 });
    expect(shownAt([215, 215], { copy: true })).toMatchObject({ x: 210, y: 210, width: 40, height: 40 });
  });
});

describe("P1-B-08 a drag with Alt", () => {
  it("copies the layer in the frame, not the frame, and leaves the original", () => {
    const { store, page, byId, box, childrenOf, drop, snapshot } = setup(board());
    const before = snapshot();
    const dot = JSON.stringify(byId("Dot"));
    const result = drop(["Dot"], [165, 165], [215, 215], { copy: true });
    expect(result.selection).toEqual(["copy-1"]);
    expect(page().nodes).toHaveLength(7);
    expect(childrenOf("Card")).toEqual(["Dot", "copy-1"]);
    expect(JSON.stringify(byId("Dot"))).toBe(dot);
    expect(box("copy-1")).toMatchObject({ x: 210, y: 210, width: 40, height: 40 });
    store.undo();
    expect(snapshot()).toBe(before);
    store.redo();
    expect(childrenOf("Card")).toEqual(["Dot", "copy-1"]);
  });

  it("copies into another frame; a copied frame brings its layers and what points to them", () => {
    const layers = board();
    layers.splice(3, 0, layer("rect", "Shape", [60, 10, 40, 40], { inside: "Card" }));
    layers[2]!.surface = { mask: { kind: "alpha", mask_id: "Shape" } } as unknown as Node["surface"];
    const { byId, childrenOf, drop } = setup(layers);
    drop(["Dot"], [165, 165], [600, 400], { copy: true });
    expect(childrenOf("Board")).toEqual(["Card", "Bar", "copy-1"]);
    const { selection } = drop(["Card"], [300, 280], [900, 480], { copy: true });
    const copy = byId(selection[0]!);
    expect(copy.parent_id).toBeNull();
    const [dot, shape] = copy.children.map((child) => byId(child.value));
    expect(dot!.name).toBe("Dot");
    expect((dot!.surface as unknown as { mask: { mask_id: string } }).mask.mask_id).toBe(shape!.id.value);
    expect([dot!.geometry, shape!.geometry]).toEqual([byId("Dot").geometry, byId("Shape").geometry]);
  });
});

describe("the picture during a drag is the document after it", () => {
  it("for moves, new parents and copies", () => {
    const cases: Array<[string[], [number, number], [number, number], boolean]> = [
      [["Dot"], [165, 165], [200, 200], false],
      [["Loose", "Bar"], [820, 120], [220, 220], false],
      [["Card"], [300, 280], [900, 480], true],
    ];
    for (const [ids, from, to, copy] of cases) {
      const { store, page, outcome } = setup(board());
      const base = store.getDocument();
      const result = outcome(ids, from, to, { copy });
      if (!result.ok) throw new Error(result.message);
      const shown = previewDocument(base, page().id.value, result.batch.operations)!.manifest.pages[0]!;
      const kept = shown.nodes.filter((node) => base.manifest.pages[0]!.nodes.includes(node)).length;
      expect(kept).toBeGreaterThan(0);
      expect(applyCanvasCommand(store, result.batch).ok).toBe(true);
      expect(shown.ordered_root_ids).toEqual(page().ordered_root_ids);
      expect(JSON.parse(JSON.stringify(shown.nodes))).toEqual(JSON.parse(JSON.stringify(page().nodes)));
    }
  });
});

describe("layers of one parent moved down together", () => {
  it("keep their order", () => {
    const { store, page, childrenOf } = setup(["A", "B", "C", "D", "E"].map((name, index) => layer("rect", name, [index * 20, 0, 10, 10])));
    const place = resolveDropTarget(page(), ["A", "B"], "D", "after");
    if (!place.ok) throw new Error(place.message);
    const built = reparentCommand({ document: store.getDocument(), pageId: page().id.value, ids: ["A", "B"], ...place.target });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(childrenOf(null)).toEqual(["C", "D", "A", "B", "E"]);
  });
});
