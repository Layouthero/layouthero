import { describe, expect, it } from "vitest";
import type { Page } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { chipInView, chipPlaces } from "./sizeChip.ts";

const page = documentOf("Chip", [
  [
    layer("frame", "Screen", [0, 0, 400, 400], {}),
    layer("text", "Title", [20, 20, 200, 40], { inside: "Screen" }),
    layer("text", "Lead", [20, 70, 200, 40], { inside: "Screen" }),
    layer("rect", "Alone", [20, 300, 200, 40], { inside: "Screen" }),
    layer("frame", "Below", [0, 440, 400, 400], {}),
  ],
]).manifest.pages[0]! as Page;
const local = (id: string) => page.nodes.find((node) => node.id.value === id)!.geometry;
const places = (id: string, zoom = 1, on = page) => chipPlaces(on, [id], local(id), zoom, local);

describe("the chip with the size", () => {
  it("is not over the text below the chosen layer, nor over the name of its frame: it stands beside the layer", () => {
    expect(places("Title")).toEqual(["right", "left"]);
  });

  it("goes over the layer when the place below is taken", () => {
    const closer = (id: string) => (id === "Lead" ? { x: 20, y: 345, width: 200, height: 40 } : local(id));
    expect(chipPlaces(page, ["Alone"], local("Alone"), 1, closer)[0]).toBe("above");
  });

  it("is under the layer where only the frame that holds it lies there", () => {
    expect(places("Alone")[0]).toBe("below");
    expect(places("Lead")[0]).toBe("below");
  });

  it("counts in points of the screen: far out it would reach the next frame", () => {
    expect(places("Screen")[0]).toBe("below");
    expect(places("Screen", 0.5)[0]).toBe("right");
  });

  it("a picture may be under it where there is no free place, words may not", () => {
    const photo = { ...page, nodes: page.nodes.map((node) => (node.name === "Lead" ? { ...node, kind: "image" } : node)) } as Page;
    expect(chipPlaces(photo, ["Title"], local("Title"), 1, local)).toEqual(["right", "left"]);
    expect(chipPlaces(photo, ["Title"], local("Title"), 1, local, true)[0]).toBe("below");
    expect(chipPlaces(page, ["Title"], local("Title"), 1, local, true)).toEqual(["right", "left"]);
  });

  it("a hidden layer is not covered", () => {
    const hidden = { ...page, nodes: page.nodes.map((node) => (node.name === "Lead" ? { ...node, visible: false } : node)) } as Page;
    expect(places("Title", 1, hidden)[0]).toBe("below");
  });

  it("with no free place beside the layer it stays at the layer: off the near edge of its frame, inside a large layer, over the design beside a small one", () => {
    const root = { x: 0, y: 100, width: 400, height: 400 };
    const title = { x: 20, y: 120, width: 360, height: 40 };
    const wide = { x: -200, y: 0, width: 800, height: 700 };
    const narrow = { x: 0, y: 0, width: 400, height: 700 };
    expect(chipInView([], title, 1, wide, [root])).toEqual({ x: 452, y: 131 });
    // Another frame stands there: the other side.
    expect(chipInView([], title, 1, wide, [root, { x: 440, y: 100, width: 400, height: 400 }])).toEqual({ x: -52, y: 131 });
    // The edge is far on the screen: a size out there belongs to nothing.
    expect(chipInView([], { ...title, x: 60, width: 200 }, 1, wide, [root])).toBe("below");
    expect(chipInView([], { ...title, x: 60, width: 200 }, 0.2, { x: -2000, y: -2000, width: 9000, height: 9000 }, [root])).toMatchObject({ y: 95 });
    // A large layer has room for it inside; a small one has it under it, over the design.
    expect(chipInView([], { x: 60, y: 120, width: 280, height: 200 }, 1, wide, [root])).toBe("inside");
    expect(chipInView([], title, 1, narrow, [root])).toBe("below");
    // Beside a small one a place without words comes first.
    expect(chipInView([], title, 1, narrow, [root], ["above"])).toBe("above");
    // The lower edge is out of view: the other way in.
    expect(chipInView([], { x: 60, y: 60, width: 280, height: 900 }, 1, narrow, [root])).toBe("above");
    // A free place beside the layer comes first; a layer out of view has no sign of it at the edge of its frame.
    expect(chipInView(["right"], { ...title, width: 200 }, 1, narrow, [root])).toBe("right");
    expect(chipInView([], title, 1, { x: 0, y: 200, width: 900, height: 400 }, [root])).toBe("below");
  });

  it("gives way to a handle drawn where it would lie", () => {
    // Three layers in one row: the middle one has its handle where a size inside the box would be.
    const row = { x: 0, y: 0, width: 650, height: 120 };
    const view = { x: -100, y: -100, width: 1000, height: 600 };
    const handle = { x: 325, y: 60 };
    expect(chipInView([], row, 0.47, view, [], ["below"])).toBe("inside");
    expect(chipInView([], row, 0.47, view, [], ["below"], [handle])).toBe("below");
    // The handle of a grid stands beside the corner of a narrow layer, where the size would be under it.
    const narrow = { x: 100, y: 100, width: 60, height: 60 };
    expect(chipInView(["below", "above"], narrow, 1, view, [], [], [{ x: 170, y: 176 }])).toBe("above");
    expect(chipInView(["below", "above"], narrow, 1, view, [], [], [{ x: 400, y: 176 }])).toBe("below");
  });

  it("the size is always shown and never cut: a free place in view first, then any place in view, under the layer when it can be", () => {
    const box = local("Alone");
    const view = { x: 0, y: 0, width: 400, height: 345 };
    expect(chipInView(["below", "above"], box, 1, view)).toBe("above");
    expect(chipInView(["below"], box, 1, view)).toBe("above");
    expect(chipInView([], box, 1, { ...view, height: 800 })).toBe("below");
    expect(chipInView([], box, 1, { x: 30, y: 305, width: 20, height: 20 })).toBe("below");
  });
});
