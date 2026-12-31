// P1-B-05: the frame and the place of pasted layers. The payload is the real one, the boxes are what the engine reports.
import { describe, expect, it } from "vitest";
import { DocumentStore, planClipboardPaste, serializeClipboard, type ClipboardPagePlace, type Node, type Page } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { boxesOf } from "../test/sceneBoxes.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { makeWorld, worldRect } from "./hierarchyCommand.ts";
import { chosenFrames, pastePlace, putPasted, type PasteRequest } from "./pastePlace.ts";
import { allBeside } from "./selection.ts";
import type { Rect } from "./types.ts";

const row = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as unknown as Node["layout"];
const VIEW: Rect = { x: -100, y: -100, width: 1400, height: 900 };

function setup(layers: Node[]) {
  const store = new DocumentStore({ document: documentOf("Paste", [layers]) });
  const page = () => store.getDocument().manifest.pages[0]!;
  const childrenOf = (id: string | null) => (id === null ? page().ordered_root_ids : page().nodes.find((node) => node.id.value === id)!.children).map(({ value }) => value);
  let count = 0;
  /** Copies the layers, then pastes them with this selection. */
  const paste = (ids: string[], selection: string[], how: { view?: Rect; mode?: PasteRequest["mode"]; parentId?: string | null; foreign?: boolean } = {}) => {
    const document = store.getDocument();
    const sceneNodes = boxesOf(page().nodes);
    const world = makeWorld(page(), sceneNodes);
    const box = (id: string) => ({ rotation: 0, ...worldRect(world, id) });
    const pagePlaces = new Map(ids.map((id): [string, ClipboardPagePlace] => {
      const parent = page().nodes.find((node) => node.id.value === id)!.parent_id;
      return [id, { box: box(id), parent: parent ? box(parent.value) : null }];
    }));
    const payload = serializeClipboard(document, page().id, ids, { pagePlaces });
    const place = pastePlace({
      page: page(),
      sceneNodes,
      view: how.view ?? VIEW,
      selection,
      layers: payload.subtrees.map(({ root, page_place }) => ({ geometry: root.geometry, drawn: page_place })),
      sources: how.foreign ? [] : payload.subtrees.map(({ root }) => root.id.value),
      mode: how.mode ?? "kept",
      ...(how.parentId !== undefined ? { parentId: how.parentId } : {}),
    });
    const plan = planClipboardPaste({ document, pageId: page().id, payload, parentId: place.parentId, idFactory: () => ({ value: `copy-${(count += 1)}` }) });
    if (!plan.ok) throw new Error(plan.message);
    const made = plan.root_ids.map(({ value }) => value);
    const applied = applyCanvasCommand(store, { expected_revision: document.manifest.revision, operations: putPasted(plan.operations, page(), made, place) });
    if (!applied.ok) throw new Error(applied.error.message);
    const boxes = boxesOf(page().nodes);
    return {
      place,
      made,
      nodes: made.map((id) => page().nodes.find((node) => node.id.value === id)!),
      boxes: made.map((id) => boxes.find((item) => item.id === id)!),
    };
  };
  return { store, page, childrenOf, paste };
}

const board = () => [
  layer("frame", "One", [0, 0, 400, 600]),
  layer("rect", "Header", [20, 30, 200, 40], { inside: "One" }),
  layer("frame", "Two", [500, 0, 400, 600]),
  layer("rect", "Loose", [1000, 40, 80, 60]),
];

describe("pasted layers", () => {
  it("go into the selected frame, to the same place that they had in theirs; undo and redo", () => {
    const { store, childrenOf, paste } = setup(board());
    const before = JSON.stringify(store.getDocument().manifest.pages);
    const { nodes, boxes, place } = paste(["Header"], ["Two"]);
    expect(place.parentName).toBe("Two");
    expect(childrenOf("Two")).toEqual(["copy-1"]);
    expect(nodes[0]!.geometry).toMatchObject({ x: 20, y: 30, width: 200, height: 40 });
    expect(boxes[0]).toMatchObject({ x: 520, y: 30 });
    store.undo();
    expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
    store.redo();
    expect(childrenOf("Two")).toEqual(["copy-1"]);
  });

  it("lie beside what was copied while that is still selected: a frame does not take its own copy in", () => {
    const { childrenOf, paste } = setup(board());
    paste(["Header"], ["Header"]);
    expect(childrenOf("One")).toEqual(["Header", "copy-1"]);
    const two = paste(["Two"], ["Two"]);
    expect(childrenOf(null)).toEqual(["One", "Two", "Loose", two.made[0]]);
    expect(childrenOf("Two")).toEqual([]);
  });

  it("several layers go into the frame that the selected ones share", () => {
    const { childrenOf, paste } = setup([...board(), layer("rect", "Line", [20, 90, 200, 4], { inside: "One" })]);
    const { boxes } = paste(["Header", "Line"], ["Header", "Line"]);
    expect(childrenOf("One")).toEqual(["Header", "Line", "copy-1", "copy-2"]);
    expect(boxes.map(({ x, y }) => [x, y])).toEqual([[20, 30], [20, 90]]);
  });

  it("with nothing selected keep their place on the page, in the frame that lies there", () => {
    const { childrenOf, paste } = setup(board());
    const { boxes } = paste(["Header"], []);
    expect(childrenOf("One")).toEqual(["Header", "copy-1"]);
    expect(boxes[0]).toMatchObject({ x: 20, y: 30 });
  });

  it("land in the middle of the view when their old place is out of sight, over no other layer", () => {
    const { paste } = setup(board());
    const view = { x: 2000, y: 0, width: 800, height: 600 };
    const { boxes, place } = paste(["Loose"], [], { view });
    expect(place.parentId).toBeNull();
    expect(boxes[0]).toMatchObject({ x: 2360, y: 270, width: 80, height: 60 });
    // "In place" does not look at the view.
    expect(paste(["Loose"], [], { view, mode: "same" }).boxes[0]).toMatchObject({ x: 1000, y: 40 });
  });

  it("a layer of the page lands in the middle of the frame when its place lies outside of it, and where it is when inside", () => {
    const { paste } = setup(board());
    expect(paste(["Loose"], ["Two"]).boxes[0]).toMatchObject({ x: 660, y: 270 });
    const inside = setup([layer("frame", "Two", [500, 0, 400, 600]), layer("rect", "Over", [540, 60, 80, 60])]);
    expect(inside.paste(["Over"], ["Two"]).nodes[0]!.geometry).toMatchObject({ x: 40, y: 60 });
  });

  it("take their turn right after the selected layer of a row", () => {
    const { childrenOf, paste } = setup([
      ...board(),
      layer("frame", "Row", [0, 700, 400, 80], { layout: row }),
      layer("rect", "A", [0, 0, 60, 60], { inside: "Row" }),
      layer("rect", "B", [0, 0, 60, 60], { inside: "Row" }),
    ]);
    const { made } = paste(["Header", "Loose"], ["A"]);
    expect(childrenOf("Row")).toEqual(["A", ...made, "B"]);
    const last = paste(["A"], ["Row"]);
    expect(childrenOf("Row").at(-1)).toBe(last.made[0]);
  });

  it("keep a pin in a frame and lose it on the page; a size that an auto layout gave stays", () => {
    const layers = [
      ...board(),
      layer("frame", "Row", [0, 700, 400, 80], { layout: row }),
      layer("rect", "Wide", [0, 0, 60, 60], { inside: "Row" }),
    ];
    layers[1]!.placement = { x: { kind: "end", offset: 20 }, y: { kind: "start", offset: 30 } } as Node["placement"];
    layers[5]!.size_mode = ["fill", "fixed"];
    const { paste } = setup(layers);
    expect(paste(["Header"], ["Two"]).nodes[0]!.placement).toEqual({ x: { kind: "end", offset: 20 }, y: { kind: "start", offset: 30 } });
    const onPage = paste(["Header"], ["Loose"]);
    expect(onPage.nodes[0]!.placement ?? null).toBeNull();
    expect(onPage.boxes[0]).toMatchObject({ x: 180, y: 30 });
    expect(paste(["Wide"], ["Two"]).nodes[0]!.size_mode).toEqual(["fixed", "fixed"]);
  });

  it("a layer pinned to both sides goes into another frame with its pins", () => {
    const layers = board();
    layers[1]!.placement = { x: { kind: "stretch", start: 10, end: 20 }, y: { kind: "start", offset: 30 } };
    layers[1]!.size_mode = ["fill", "fixed"];
    const { nodes } = setup(layers).paste(["Header"], ["Two"]);
    expect(nodes[0]!.placement).toEqual({ x: { kind: "stretch", start: 10, end: 20 }, y: { kind: "start", offset: 30 } });
    expect(nodes[0]!.size_mode).toEqual(["fill", "fixed"]);
  });

  it("from outside look for a free place, in the selected frame or beside the work", () => {
    const { page } = setup(board());
    const ask = (selection: string[]) =>
      pastePlace({ page: page(), sceneNodes: boxesOf(page().nodes), view: VIEW, selection, layers: [{ geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }], mode: "free" });
    expect(ask(["Two"])).toMatchObject({ parentId: "Two", geometry: [{ x: 150, y: 250 }] });
    const beside = ask(["Loose"]);
    expect(beside.parentId).toBeNull();
    for (const { geometry: box } of page().nodes.filter((node) => !node.parent_id)) {
      const { x, y } = beside.geometry[0]!;
      expect(x >= box.x + box.width || x + 100 <= box.x || y >= box.y + box.height || y + 100 <= box.y).toBe(true);
    }
  });
});

describe("P2-B-02 select all", () => {
  it("takes the layers beside the selected one, or those of the page, without hidden and locked ones", () => {
    const layers = [...board(), layer("rect", "Line", [20, 90, 200, 4], { inside: "One" })];
    layers[3]!.locked = true;
    const { page } = setup(layers);
    expect(allBeside(page(), [])).toEqual(["One", "Two"]);
    expect(allBeside(page(), ["Header"])).toEqual(["Header", "Line"]);
    expect(allBeside(page(), ["Two"])).toEqual(["One", "Two"]);
  });
});

describe("V5-F11 paste into a turned or a grid frame", () => {
  const grid = { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as Node["layout"];

  it("a turned frame takes the copy at the same place inside it, turned with it", () => {
    const layers = board();
    layers[2]!.geometry.rotation = 90;
    const { childrenOf, paste } = setup(layers);
    const { nodes } = paste(["Header"], ["Two"]);
    expect(childrenOf("Two")).toEqual(["copy-1"]);
    expect(nodes[0]!.geometry).toMatchObject({ x: 20, y: 30, width: 200, height: 40, rotation: 0 });
  });

  it("a grid takes the copy as its next layer, or right after the selected one", () => {
    const { childrenOf, paste } = setup([
      ...board(),
      layer("frame", "Grid", [0, 700, 400, 200], { layout: grid }),
      layer("rect", "A", [0, 0, 60, 60], { inside: "Grid" }),
      layer("rect", "B", [0, 0, 60, 60], { inside: "Grid" }),
    ]);
    expect(paste(["Header"], ["A"]).place.flows).toBe(true);
    expect(childrenOf("Grid")).toEqual(["A", "copy-1", "B"]);
    paste(["Header"], ["Grid"]);
    expect(childrenOf("Grid")).toEqual(["A", "copy-1", "B", "copy-2"]);
  });
});

describe("V5-F11 several chosen frames", () => {
  // Read only: the rule needs no component behind the instance.
  const page = { nodes: [layer("frame", "a", [0, 0, 100, 100]), layer("frame", "b", [200, 0, 100, 100]), layer("instance", "i", [400, 0, 10, 10]), layer("rect", "r", [500, 0, 10, 10])] } as unknown as Page;

  it("each takes a copy; an instance among them takes none", () => {
    expect(chosenFrames(page, ["a", "b"], [])).toEqual({ frames: ["a", "b"], instances: 0 });
    expect(chosenFrames(page, ["a", "i"], [])).toEqual({ frames: ["a"], instances: 1 });
  });

  it("is not asked for by one layer, a mixed choice, instances alone or a copied frame", () => {
    for (const chosen of [["a"], ["a", "r"], ["i", "i"], ["r", "i"]]) expect(chosenFrames(page, chosen, [])).toBeNull();
    expect(chosenFrames(page, ["a", "b"], ["a"])).toBeNull();
  });
});
