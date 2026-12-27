// P1-B-05, P1-B-06, P1-B-07: the frame, the place, the colour and the first text of a new layer.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, DocumentStore, parseDocumentJson, type ColorValue, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { createInstanceCommand } from "./componentCommand.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { dropFinder } from "./dropTarget.ts";
import { createNodeCommand, createRectCommand } from "./frameCommand.ts";
import { colourAt, freeSpot, iconInk, newLayerPaint, placeAt, putInFrame, sizeInPlace, spotInModes } from "./newLayer.ts";
import { newTextOperations } from "./newText.ts";
import type { Rect, SceneBox } from "./types.ts";

function setup(layers: Node[], boxes: Record<string, Rect & { rotation?: number }>) {
  const document = documentOf("New", [layers]);
  const page = document.manifest.pages[0]!;
  const scene = page.nodes.map((node) => ({ id: node.id.value, kind: node.kind, painted: true, ...(boxes[node.name] ?? node.geometry) }) as unknown as SceneBox);
  const idOf = (name: string) => page.nodes.find((node) => node.name === name)!.id.value;
  const nameOf = (id: string | null) => page.nodes.find((node) => node.id.value === id)?.name ?? null;
  return { document, page, scene, idOf, nameOf };
}
const row = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as unknown as Node["layout"];

describe("a new layer in its frame", () => {
  const draw = (layers: Node[], boxes: Record<string, Rect & { rotation?: number }>, rect: Rect) => {
    const { document, page, scene, nameOf } = setup(layers, boxes);
    const place = placeAt(dropFinder(page, scene, [], rect), rect.x, rect.y);
    const built = createRectCommand({ document, pageId: page.id.value, name: "New", geometry: rect });
    if (!built.ok) throw new Error(built.message);
    const batch = putInFrame(built.batch, page, scene, place, rect);
    const store = new DocumentStore({ document });
    const applied = applyCanvasCommand(store, batch);
    expect(applied.ok).toBe(true);
    const after = store.getDocument().manifest.pages[0]!;
    const made = after.nodes.find((node) => node.id.value === built.nodeId)!;
    const parent = after.nodes.find((node) => node.id.value === made.parent_id?.value);
    return { made, parent: nameOf(made.parent_id?.value ?? null), order: (parent?.children ?? after.ordered_root_ids).map((id) => (id.value === built.nodeId ? "new" : nameOf(id.value))), store, document };
  };

  it("takes the innermost frame and a box that is local to it; undo gives the old document", () => {
    const { made, parent, store, document } = draw(
      [layer("frame", "Board", [100, 100, 600, 400]), layer("frame", "Card", [40, 40, 200, 200], { inside: "Board" })],
      { Card: { x: 140, y: 140, width: 200, height: 200 } },
      { x: 160, y: 170, width: 50, height: 30 },
    );
    expect(parent).toBe("Card");
    expect(made.geometry).toEqual({ x: 20, y: 30, width: 50, height: 30, rotation: 0 });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toEqual(document.manifest.pages);
  });

  it("passes over locked and hidden frames", () => {
    for (const shut of [{ locked: true }, { visible: false }]) {
      const { parent } = draw(
        [layer("frame", "Board", [0, 0, 600, 400]), { ...layer("frame", "Card", [40, 40, 200, 200], { inside: "Board" }), ...shut }],
        {},
        { x: 60, y: 70, width: 50, height: 30 },
      );
      expect(parent).toBe("Board");
    }
  });

  it("stands upright on the page inside a turned frame", () => {
    const { made } = draw([layer("frame", "Turned", [0, 0, 1, 1], { geometry: { x: 100, y: 100, width: 200, height: 100, rotation: 90 } })], { Turned: { x: 100, y: 100, width: 200, height: 100, rotation: 90 } }, { x: 180, y: 130, width: 20, height: 40 });
    expect(made.geometry.rotation).toBe(-90);
    // Its middle (190, 150) turned back by 90 degrees round the middle of the frame (200, 150).
    expect([made.geometry.x + 10, made.geometry.y + 20]).toEqual([100, 60]);
  });

  it("gets the slot under the pointer in a row", () => {
    const boxes = { Row: { x: 0, y: 0, width: 400, height: 80 }, A: { x: 10, y: 10, width: 60, height: 60 }, B: { x: 80, y: 10, width: 60, height: 60 } };
    const layers = () => [layer("frame", "Row", [0, 0, 400, 80], { layout: row }), layer("rect", "A", [0, 0, 60, 60], { inside: "Row" }), layer("rect", "B", [0, 0, 60, 60], { inside: "Row" })];
    expect(draw(layers(), boxes, { x: 4, y: 20, width: 20, height: 20 }).order).toEqual(["new", "A", "B"]);
    expect(draw(layers(), boxes, { x: 74, y: 20, width: 20, height: 20 }).order).toEqual(["A", "new", "B"]);
    expect(draw(layers(), boxes, { x: 300, y: 20, width: 20, height: 20 }).order).toEqual(["A", "B", "new"]);
  });
});

describe("the free place with a chosen layer inside a frame", () => {
  const view = { x: 0, y: 0, width: 800, height: 600 };
  const size = { width: 20, height: 20 };
  const rowFrame = () => [
    layer("frame", "Row", [0, 0, 400, 80], { layout: row }),
    layer("rect", "A", [0, 0, 60, 60], { inside: "Row" }),
    layer("rect", "B", [0, 0, 60, 60], { inside: "Row" }),
    layer("rect", "C", [0, 0, 60, 60], { inside: "Row" }),
  ];
  const sceneOf = (page: ReturnType<typeof setup>["page"]) => page.nodes.map((node) => ({ id: node.id.value, kind: node.kind, painted: true, ...(page.nodes.find((n) => n.name === node.name)?.geometry ?? node.geometry) })) as unknown as SceneBox[];

  it("goes into the auto layout after the chosen layer", () => {
    const { page } = setup(rowFrame(), {});
    const spot = freeSpot({ page, sceneNodes: sceneOf(page), view, selection: [page.nodes[2]!.id.value], size });
    expect(spot.place).toEqual({ parentId: "Row", before: "C", line: null });
  });

  it("goes into the plain frame of a chosen layer", () => {
    const { page } = setup(
      [layer("frame", "Board", [0, 0, 400, 300]), layer("rect", "Taken", [140, 120, 120, 60], { inside: "Board" })],
      {},
    );
    const spot = freeSpot({ page, sceneNodes: sceneOf(page), view, selection: [page.nodes[1]!.id.value], size });
    expect(spot.place.parentId).toBe("Board");
  });

  it("does not target a locked chosen frame or a locked parent", () => {
    const { page } = setup([{ ...layer("frame", "Board", [0, 0, 400, 300]), locked: true }], {});
    expect(freeSpot({ page, sceneNodes: sceneOf(page), view, selection: [page.nodes[0]!.id.value], size: { width: 100, height: 40 } }).place.parentId).toBeNull();
    const inner = setup([{ ...layer("frame", "Board", [0, 0, 400, 300]), locked: true }, layer("rect", "Taken", [10, 10, 50, 50], { inside: "Board" })], {});
    expect(freeSpot({ page: inner.page, sceneNodes: sceneOf(inner.page), view, selection: [inner.page.nodes[1]!.id.value], size }).place.parentId).toBeNull();
  });
});

describe("the colour of a new layer", () => {
  const grey = (value: number): ColorValue => ({ r: value, g: value, b: value, a: 255 });
  it("can be told from every grey it is drawn on", () => {
    for (let value = 0; value <= 255; value += 1) {
      for (const kind of ["rect", "ellipse", "frame"] as const) {
        const paint = newLayerPaint(kind, grey(value), false) as ColorValue;
        expect(contrastRatio(paint, grey(value)), `${kind} on ${value}`).toBeGreaterThanOrEqual(1.25);
      }
      expect(contrastRatio(newLayerPaint("text", grey(value), false) as ColorValue, grey(value)), `text on ${value}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("is white for a frame on the page and black for a text there", () => {
    expect(newLayerPaint("frame", null, true)).toMatchObject({ r: 255, g: 255, b: 255 });
    expect(newLayerPaint("text", null, true)).toMatchObject({ r: 0, g: 0, b: 0 });
  });

  it("reads the colour that shows at the point, through layers without one", () => {
    const { document, page, scene } = setup(
      [layer("frame", "Night", [0, 0, 200, 200], { rgb: [16, 16, 24] }), layer("rect", "Day", [100, 0, 100, 200], { inside: "Night", rgb: [250, 250, 250] })],
      {},
    );
    expect(colourAt(document, page, scene, 40, 40)).toEqual({ r: 16, g: 16, b: 24, a: 255 });
    expect(colourAt(document, page, scene, 140, 40)).toEqual({ r: 250, g: 250, b: 250, a: 255 });
    expect(colourAt(document, page, scene, 400, 40)).toBeNull();
  });
});

describe("the free place for something inserted", () => {
  const view = { x: 0, y: 0, width: 800, height: 600 };
  const size = { width: 100, height: 40 };
  const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it("is the middle of an empty view", () => {
    const { page, scene } = setup([], {});
    expect(freeSpot({ page, sceneNodes: scene, view, selection: [], size })).toMatchObject({ place: { parentId: null }, rect: { x: 350, y: 280 } });
  });

  it("is in the selected frame, beside what lies there", () => {
    const { page, scene, idOf } = setup(
      [layer("frame", "Board", [0, 0, 400, 300]), layer("rect", "Taken", [140, 120, 120, 60], { inside: "Board" })],
      {},
    );
    const spot = freeSpot({ page, sceneNodes: scene, view, selection: [idOf("Board")], size });
    expect(spot.place.parentId).toBe(idOf("Board"));
    expect(overlap(spot.rect, { x: 140, y: 120, width: 120, height: 60 })).toBe(false);
    expect(spot.rect.x >= 0 && spot.rect.y >= 0 && spot.rect.x + 100 <= 400 && spot.rect.y + 40 <= 300).toBe(true);
  });

  it("is in the frame in view before the first picture is drawn too, with and without an auto layout", () => {
    for (const layout of [undefined, row]) {
      const { page, scene, idOf } = setup([{ ...layer("frame", "Board", [0, 0, 1200, 900]), ...(layout ? { layout } : {}) }, layer("frame", "Hidden", [0, 0, 1200, 900])], {});
      page.nodes.find((node) => node.name === "Hidden")!.visible = false;
      const spot = freeSpot({ page, sceneNodes: null, view, selection: [], size });
      expect(spot.place.parentId).toBe(idOf("Board"));
      expect(spot).toEqual(freeSpot({ page, sceneNodes: scene.filter((box) => box.id === idOf("Board")), view, selection: [], size }));
    }
  });

  it("is beside a selected frame of the same size: an instance does not go into the frame its component was made from", () => {
    for (const layout of [undefined, row]) {
      const { page, scene, idOf } = setup([{ ...layer("frame", "Button", [350, 280, 100, 40]), ...(layout ? { layout } : {}) }], {});
      const spot = freeSpot({ page, sceneNodes: scene, view, selection: [idOf("Button")], size });
      expect(spot.place.parentId).toBeNull();
      expect(overlap(spot.rect, { x: 350, y: 280, width: 100, height: 40 })).toBe(false);
    }
  });

  it("is on the page beside the work when the frame is full, and never at a point that hides it", () => {
    const { page, scene, idOf } = setup([layer("frame", "Board", [0, 0, 800, 600]), layer("rect", "All", [0, 0, 800, 600], { inside: "Board" })], {});
    const spot = freeSpot({ page, sceneNodes: scene, view, selection: [idOf("Board")], size });
    expect(spot.place.parentId).toBeNull();
    expect(spot.rect.x).toBeGreaterThanOrEqual(800);
  });
});

describe("a text written before its layer exists", () => {
  const start = (name = "Card") => {
    const kit = setup([layer("frame", "Card", [40, 40, 240, 200])], {});
    const rect = { x: 60, y: 70, width: 1, height: 20 };
    const built = createNodeCommand({ kind: "text", name: "Words", document: kit.document, pageId: kit.page.id.value, geometry: rect });
    if (!built.ok) throw new Error(built.message);
    const place = { parentId: name === "" ? null : kit.idOf(name), before: null, line: null };
    const [create] = putInFrame(built.batch, kit.page, kit.scene, place, rect).operations;
    if (create?.kind !== "CreateNode") throw new Error("no node");
    const node: Node = { ...create.node, size_mode: ["hug", "hug"] };
    return { ...kit, text: { operations: [{ ...create, node }], node, rect } };
  };
  const created = (operations: readonly { kind: string }[]) => (operations[0] as unknown as { node: Node }).node;

  it("gets the size the engine measures, and an estimate without an engine", () => {
    const { page, text } = start();
    const measured = created(newTextOperations(text, page, "Ala", () => ({ width: 23.4, height: 19.2 })).operations);
    expect(measured.geometry).toMatchObject({ x: 20, y: 30, width: 24, height: 20 });
    expect(measured.text?.characters).toBe("Ala");
    const guessed = created(newTextOperations(text, page, "Ala\nma kota", () => null).operations);
    expect(guessed.geometry.width).toBeGreaterThan(30);
    expect(guessed.geometry.height).toBeGreaterThan(30);
  });

  it("goes to its place on the page when the frame is gone", () => {
    const { page, text } = start();
    const without = { ...page, nodes: [], ordered_root_ids: [] };
    const orphan = created(newTextOperations(text, without, "Ala", () => null).operations);
    expect(orphan.parent_id).toBeNull();
    expect(orphan.geometry).toMatchObject({ x: 60, y: 70, rotation: 0 });
  });
});

describe("the color of a new icon", () => {
  it("is dark, and white only where the dark one is hard to see and white is easier", () => {
    const white = { r: 255, g: 255, b: 255, a: 255 };
    const dark = iconInk(null);
    expect(iconInk(white)).toEqual(dark);
    expect(iconInk({ r: 0, g: 0, b: 0, a: 255 })).toEqual(white);
    expect(contrastRatio(iconInk({ r: 20, g: 24, b: 40, a: 255 }), { r: 20, g: 24, b: 40, a: 255 })).toBeGreaterThanOrEqual(3);
  });
});

describe("a component put into a frame in a mode", () => {
  const file = JSON.parse(readFileSync("../../packages/core/src/__fixtures__/instance-in-mode-parity.json", "utf8")) as { document: unknown };
  const parsed = parseDocumentJson(JSON.stringify(file.document));
  if (!parsed.ok) throw parsed.error;
  const document = parsed.value;
  const page = document.manifest.pages[0]!;
  const built = createInstanceCommand({ document, pageId: page.id.value, componentId: "card" });
  if (!built.ok) throw new Error(built.message);

  it("is as large as it is seen there, and stays under the pointer", () => {
    const size = { width: 240, height: 60 };
    expect(sizeInPlace(document, page, built.batch, null, size)).toEqual(size);
    expect(sizeInPlace(document, page, built.batch, "board", size)).toEqual({ width: 240, height: 40 });
    const spot = { place: { parentId: "inner", before: null, line: null }, rect: { x: 10, y: 20, ...size } };
    expect(spotInModes(document, page, built.batch, spot).rect).toEqual({ x: 10, y: 30, width: 240, height: 40 });
  });
});
