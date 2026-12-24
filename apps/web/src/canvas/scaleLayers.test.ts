import { describe, expect, it } from "vitest";
import { DocumentStore } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { resizeOperations, scaledRect, settledTurn, turnOperations, turnedBy } from "./scaleLayers.ts";

const from = { x: 0, y: 0, width: 200, height: 100 };

describe("several layers in one box", () => {
  it("keep their places and sizes in proportion to the box", () => {
    expect(scaledRect({ x: 100, y: 50, width: 100, height: 50, rotation: 0 }, from, { x: 10, y: 0, width: 400, height: 50 })).toEqual({ x: 210, y: 25, width: 200, height: 25 });
  });

  it("a layer on its side grows along the side that is stretched", () => {
    const { width, height } = scaledRect({ x: 60, y: 30, width: 80, height: 40, rotation: 90 }, from, { ...from, width: 400 });
    expect([width, height]).toEqual([80, 80]);
    expect(scaledRect({ x: 60, y: 30, width: 80, height: 40, rotation: 37 }, from, { x: 0, y: 0, width: 400, height: 200 })).toMatchObject({ width: 160, height: 80 });
  });

  it("never makes a layer smaller than one pixel", () => {
    expect(scaledRect({ x: 0, y: 0, width: 2, height: 2, rotation: 0 }, from, { x: 0, y: 0, width: 1, height: 1 })).toMatchObject({ width: 1, height: 1 });
  });
});

describe("a turn by hand", () => {
  it("ends on a whole degree, or with Shift on a multiple of 15, counted from upright", () => {
    expect(turnedBy({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 })).toBe(90);
    expect(turnedBy({ x: 0, y: 0 }, { x: -10, y: 1 }, { x: -10, y: -1 })).toBeCloseTo(11.42, 2);
    expect(settledTurn(0, 33.4, false)).toBe(33);
    expect(settledTurn(10, 33.4, true)).toBe(35);
    expect(settledTurn(170, 20, false)).toBe(20);
  });

  it("turns one layer where it is, and several around their common middle", () => {
    const store = new DocumentStore({ document: documentOf("Turn", [[layer("rect", "A", [0, 0, 100, 100]), layer("rect", "B", [100, 0, 100, 100])]]) });
    const page = store.getDocument().manifest.pages[0]!;
    const boxes = (...names: string[]) => new Map(names.map((name) => [name, page.nodes.find((node) => node.name === name)!.geometry]));
    const geometry = (operations: ReturnType<typeof turnOperations>) =>
      operations.map((operation) => (operation.kind === "UpdateNode" ? [operation.patch.geometry!.x, operation.patch.geometry!.y, operation.patch.geometry!.rotation] : []));
    expect(geometry(turnOperations(page, null, boxes("A"), { x: 50, y: 50 }, 45))).toEqual([[0, 0, 45]]);
    expect(geometry(turnOperations(page, null, boxes("A", "B"), { x: 100, y: 50 }, 90))).toEqual([
      [50, -50, 90],
      [50, 50, 90],
    ]);
    expect(turnOperations(page, null, boxes("A"), { x: 50, y: 50 }, 0)).toEqual([]);
  });
});

it("a side set by hand no longer hugs, and the other side still does", () => {
  const text = { ...layer("rect", "Text", [10, 10, 80, 20]), size_mode: ["hug", "hug"] as ["hug", "hug"] };
  const store = new DocumentStore({ document: documentOf("Hug", [[text]]) });
  const page = store.getDocument().manifest.pages[0]!;
  const edit = (rect: { x: number; y: number; width: number; height: number }) => resizeOperations(page, null, new Map([["Text", rect]]));
  expect(edit({ x: 10, y: 10, width: 120, height: 20 })).toMatchObject([{ patch: { size_mode: ["fixed", "hug"], geometry: { width: 120, height: 20 } } }]);
  expect(edit({ x: 30, y: 10, width: 80, height: 20 })[0]).not.toHaveProperty("patch.size_mode");
  expect(edit({ x: 10, y: 10, width: 80, height: 20 })).toEqual([]);
});
